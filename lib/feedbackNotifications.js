const db = require('../config/db');
const { sendStatusUpdate } = require('./mailer');

async function notifyFeedbackUpdate(feedbackId, statusName, remarks = null, options = {}) {
    const [rows] = await db.query(
        `SELECT f.id, f.reference_code, f.anonymous_reference_code,
                f.is_anonymous, f.subject, f.submitter_email,
                u.id AS user_id, u.email AS account_email,
                u.role AS account_role
         FROM feedback f
         LEFT JOIN users u ON u.id = f.submitted_by
         WHERE f.id = ?
         LIMIT 1`,
        [feedbackId]
    );
    if (!rows.length) throw new Error('Updated feedback could not be found for notification.');

    const feedback = rows[0];
    const registeredUserId = feedback.account_role === 'user' ? feedback.user_id : null;
    const destination = registeredUserId
        ? feedback.account_email
        : (Number(feedback.is_anonymous) === 1
            ? null
            : (feedback.submitter_email || null));
    // A reassignment keeps the same status, so say where the request went
    // instead of repeating "is now Assigned".
    const message = options.movedTo
        ? `Request "${feedback.subject}" was moved to ${options.movedTo}.`
        : `Request "${feedback.subject}" is now ${statusName}.`;

    if (registeredUserId) {
        await db.query(
            `INSERT INTO user_notifications (user_id, feedback_id, subject, message)
             VALUES (?, ?, ?, ?)`,
            [registeredUserId, feedback.id, `Request update: ${feedback.subject}`, message]
        );
    }

    if (!destination) return { sent: false, error: null };
    try {
        return await sendStatusUpdate(feedback, destination, statusName, remarks);
    } catch (error) {
        console.error(`Status email failed for feedback ${feedback.id}:`, error.message);
        return { sent: false, error: 'The request was updated, but its email notification could not be delivered.' };
    }
}

module.exports = { notifyFeedbackUpdate };
