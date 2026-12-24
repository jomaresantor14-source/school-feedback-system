const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../config/db');
const { requireRole } = require('../middleware/auth');
const { parseId } = require('../lib/helpers');
const path = require('path');
const fs = require('fs');
const { getUploadDirectory } = require('../lib/storage');

const router = express.Router();

const PROGRESS_STEPS = ['Received', 'Under review', 'In progress', 'Resolved'];

function progressIndex(statusName) {
    switch (statusName) {
        case 'Under Review': return 1;
        case 'In Progress':
        case 'Awaiting Admin Review':
        case 'Returned for Further Action': return 2;
        case 'Resolved': return 3;
        default: return 0;
    }
}

function relativeTime(value, now = new Date()) {
    const seconds = Math.max(0, Math.round((now - new Date(value)) / 1000));
    if (seconds < 60) return 'Just now';
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
    const days = Math.round(hours / 24);
    if (days === 1) return 'Yesterday';
    if (days < 7) return `${days} days ago`;
    return new Date(value).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' });
}

// Turn unread notification rows (newest first) into one entry per request.
// Requests still being worked on come first; resolved ones go to the bottom.
function groupNotifications(rows) {
    const byRequest = new Map();
    for (const row of rows) {
        if (!byRequest.has(row.feedback_id)) {
            byRequest.set(row.feedback_id, {
                feedback_id: row.feedback_id,
                subject: row.subject,
                status_name: row.status_name,
                latest_at: row.created_at,
                latest_message: row.message,
                progress: progressIndex(row.status_name),
                updates: []
            });
        }
        // The card already shows the subject, so drop it from each line:
        // 'Request "X" is now In Progress.' -> 'Now In Progress'
        const short = row.message
            .replace(/^Request ".*" /s, '')
            .replace(/\.$/, '')
            .replace(/^is now /, 'Now ')
            .replace(/^was moved to /, 'Moved to ');
        byRequest.get(row.feedback_id).updates.push({ message: short, created_at: row.created_at });
    }
    return [...byRequest.values()]
        .map(group => ({ ...group, unread_count: group.updates.length }))
        .sort((a, b) => {
            const aDone = a.status_name === 'Resolved' ? 1 : 0;
            const bDone = b.status_name === 'Resolved' ? 1 : 0;
            if (aDone !== bDone) return aDone - bDone;
            return new Date(b.latest_at) - new Date(a.latest_at);
        });
}

router.get('/dashboard', requireRole('user'), async (req, res) => {
    const userId = req.session.user.id;
    const rawPage = Number(req.query.page);
    const requestedPage = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
    const perPage = 20;
    const [countRows] = await db.query(
        'SELECT COUNT(*) AS total FROM feedback WHERE submitted_by = ?',
        [userId]
    );
    const total = Number(countRows[0] && countRows[0].total) || 0;
    const pages = Math.max(1, Math.ceil(total / perPage));
    const page = Math.min(requestedPage, pages);
    const [[requests], [notifications]] = await Promise.all([
        db.query(
            `SELECT f.id, f.reference_code, f.subject, f.feedback_type, f.created_at,
                    s.status_name,
                    GREATEST(
                        f.created_at,
                        COALESCE((SELECT MAX(h.changed_at) FROM feedback_history h WHERE h.feedback_id = f.id), f.created_at),
                        COALESCE((SELECT MAX(a.changed_at) FROM feedback_assignment_history a WHERE a.feedback_id = f.id), f.created_at)
                    ) AS last_updated_at,
                    (SELECT COUNT(*) FROM feedback_attachments a WHERE a.feedback_id = f.id) AS attachment_count
             FROM feedback f
             JOIN statuses s ON s.id = f.status_id
             WHERE f.submitted_by = ?
             ORDER BY f.created_at DESC
             LIMIT ? OFFSET ?`,
            [userId, perPage, (page - 1) * perPage]
        ),
        db.query(
            `SELECT n.id, n.feedback_id, n.message, n.created_at,
                    f.subject, s.status_name
             FROM user_notifications n
             JOIN feedback f ON f.id = n.feedback_id
             JOIN statuses s ON s.id = f.status_id
             WHERE n.user_id = ? AND n.read_at IS NULL
             ORDER BY n.created_at DESC, n.id DESC`,
            [userId]
        )
    ]);

    const groups = groupNotifications(notifications);
    const notificationLimit = req.query.updates === 'all' ? groups.length : 5;
    res.render('user-dashboard', {
        requests,
        notifications: groups.slice(0, notificationLimit),
        notificationTotal: groups.length,
        unreadTotal: notifications.length,
        progressSteps: PROGRESS_STEPS,
        relativeTime,
        page,
        pages
    });
});

router.get('/requests/:id', requireRole('user'), async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(404).render('error', {
        code: 404,
        title: 'Request not found',
        message: 'This request does not exist or is not available to your account.'
    });

    const [requests] = await db.query(
        `SELECT f.id, f.reference_code, f.subject, f.description, f.feedback_type,
                f.created_at, s.status_name, c.category_name
         FROM feedback f
         JOIN statuses s ON s.id = f.status_id
         JOIN categories c ON c.id = f.category_id
         WHERE f.id = ? AND f.submitted_by = ?
         LIMIT 1`,
        [id, req.session.user.id]
    );
    if (!requests.length) return res.status(404).render('error', {
        code: 404,
        title: 'Request not found',
        message: 'This request does not exist or is not available to your account.'
    });

    // Opening the request counts as reading its updates.
    await db.query(
        `UPDATE user_notifications SET read_at = CURRENT_TIMESTAMP
         WHERE feedback_id = ? AND user_id = ? AND read_at IS NULL`,
        [id, req.session.user.id]
    );

    const [[attachments], [updates]] = await Promise.all([
        db.query(
            `SELECT id, original_name, mime_type, file_size, uploaded_at
             FROM feedback_attachments WHERE feedback_id = ?
             ORDER BY id`,
            [id]
        ),
        db.query(
            `            SELECT h.changed_at, old_status.status_name AS old_status,
                   new_status.status_name AS new_status,
                   CASE WHEN h.visible_to_submitter = 1 THEN h.remarks ELSE NULL END AS remarks
             FROM feedback_history h
             LEFT JOIN statuses old_status ON old_status.id = h.old_status_id
             JOIN statuses new_status ON new_status.id = h.new_status_id
             WHERE h.feedback_id = ?
               AND (h.visible_to_submitter = 1 OR h.old_status_id IS DISTINCT FROM h.new_status_id)
             ORDER BY h.changed_at DESC, h.id DESC`,
            [id]
        )
    ]);
    res.render('user-request', { request: requests[0], attachments, updates });
});

router.get('/status', requireRole('user'), async (req, res) => {
    const [requests] = await db.query(
        `SELECT f.id, s.status_name,
                GREATEST(
                    f.created_at,
                    COALESCE((SELECT MAX(h.changed_at) FROM feedback_history h WHERE h.feedback_id = f.id), f.created_at),
                    COALESCE((SELECT MAX(a.changed_at) FROM feedback_assignment_history a WHERE a.feedback_id = f.id), f.created_at)
                ) AS last_updated_at
         FROM feedback f
         JOIN statuses s ON s.id = f.status_id
         WHERE f.submitted_by = ?
         ORDER BY f.id`,
        [req.session.user.id]
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ requests });
});

router.post('/notifications/read-all', requireRole('user'), async (req, res) => {
    await db.query(
        `UPDATE user_notifications SET read_at = CURRENT_TIMESTAMP
         WHERE user_id = ? AND read_at IS NULL`,
        [req.session.user.id]
    );
    res.redirect('/user/dashboard');
});

router.post('/notifications/request/:feedbackId/read', requireRole('user'), async (req, res) => {
    const feedbackId = parseId(req.params.feedbackId);
    if (feedbackId) {
        await db.query(
            `UPDATE user_notifications SET read_at = CURRENT_TIMESTAMP
             WHERE feedback_id = ? AND user_id = ? AND read_at IS NULL`,
            [feedbackId, req.session.user.id]
        );
    }
    res.redirect('/user/dashboard');
});

router.post('/notifications/:id/read', requireRole('user'), async (req, res) => {
    const id = parseId(req.params.id);
    if (id) {
        await db.query(
            `UPDATE user_notifications SET read_at = CURRENT_TIMESTAMP
             WHERE id = ? AND user_id = ? AND read_at IS NULL`,
            [id, req.session.user.id]
        );
    }
    res.redirect('/user/dashboard');
});

router.get('/profile', requireRole('user'), async (req, res) => {
    const [profiles] = await db.query(
        'SELECT full_name, email, created_at FROM users WHERE id = ? LIMIT 1',
        [req.session.user.id]
    );
    if (!profiles.length) return req.session.destroy(() => res.redirect('/auth/login'));
    res.render('user-profile', { profile: profiles[0], error: null, success: null });
});

router.post('/profile', requireRole('user'), async (req, res) => {
    const fullName = String((req.body && req.body.full_name) || '').trim();
    const email = String((req.body && req.body.email) || '').trim().toLowerCase();
    const profile = { full_name: fullName, email };
    const fail = (error, status = 400) => res.status(status).render('user-profile', {
        profile,
        error,
        success: null
    });
    if (!fullName || !email || fullName.length > 150 || email.length > 254) {
        return fail('Enter a name and a valid email address (maximum 150 and 254 characters).');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return fail('Enter a valid email address.');
    }

    try {
        await db.query(
            'UPDATE users SET full_name = ?, email = ? WHERE id = ? AND role = ?',
            [fullName, email, req.session.user.id, 'user']
        );
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return fail('That email address is already associated with an account.', 409);
        }
        throw error;
    }
    req.session.user.full_name = fullName;
    req.session.user.email = email;
    return res.render('user-profile', {
        profile: { ...profile, created_at: null },
        error: null,
        success: 'Your profile was updated.'
    });
});

router.post('/profile/password', requireRole('user'), async (req, res) => {
    const currentPassword = String((req.body && req.body.current_password) || '');
    const newPassword = String((req.body && req.body.new_password) || '');
    const confirmPassword = String((req.body && req.body.confirm_password) || '');
    const [profiles] = await db.query(
        'SELECT full_name, email, created_at, password_hash FROM users WHERE id = ? AND role = ? LIMIT 1',
        [req.session.user.id, 'user']
    );
    if (!profiles.length) return req.session.destroy(() => res.redirect('/auth/login'));
    const profile = profiles[0];
    let error = null;
    if (!currentPassword || !newPassword || !confirmPassword) {
        error = 'Complete all password fields.';
    } else if (newPassword.length < 12 || Buffer.byteLength(newPassword, 'utf8') > 72) {
        error = 'New password must be at least 12 characters and no more than 72 bytes.';
    } else if (newPassword !== confirmPassword) {
        error = 'The new password and confirmation do not match.';
    } else if (!(await bcrypt.compare(currentPassword, profile.password_hash))) {
        error = 'Your current password is incorrect.';
    }

    if (error) {
        return res.status(400).render('user-profile', { profile, error, success: null });
    }
    const passwordHash = await bcrypt.hash(newPassword, 12);
    await db.query('UPDATE users SET password_hash = ? WHERE id = ?', [
        passwordHash,
        req.session.user.id
    ]);
    return res.render('user-profile', {
        profile,
        error: null,
        success: 'Your password was changed successfully.'
    });
});

router.get('/attachments/:id', requireRole('user'), async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(404).render('error', {
        code: 404,
        title: 'Attachment not found',
        message: 'This attachment does not exist or is not available to your account.'
    });
    const [rows] = await db.query(
        `SELECT a.storage_name, a.original_name, a.mime_type
         FROM feedback_attachments a
         JOIN feedback f ON f.id = a.feedback_id
         WHERE a.id = ? AND f.submitted_by = ?
         LIMIT 1`,
        [id, req.session.user.id]
    );
    if (!rows.length) return res.status(404).render('error', {
        code: 404,
        title: 'Attachment not found',
        message: 'This attachment does not exist or is not available to your account.'
    });
    const uploadDirectory = getUploadDirectory();
    const filePath = path.resolve(uploadDirectory, rows[0].storage_name);
    if (!filePath.startsWith(`${uploadDirectory}${path.sep}`)) {
        throw new Error('Stored attachment path is outside the configured upload directory.');
    }
    if (!fs.existsSync(filePath)) {
        return res.status(404).render('error', {
            code: 404,
            title: 'Attachment unavailable',
            message: 'The attachment file is not available on the server.'
        });
    }
    return res.download(filePath, rows[0].original_name, {
        headers: {
            'Content-Type': 'application/octet-stream',
            'X-Content-Type-Options': 'nosniff'
        }
    });
});

module.exports = router;
