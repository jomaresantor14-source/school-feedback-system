require('dotenv').config();

const path = require('path');
const express = require('express');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);

const db = require('./config/db');
const helpers = require('./lib/helpers');
const { icon } = require('./lib/icons');
const { DEPT_ROLES } = require('./lib/constants');
const {
    ensureCsrfToken,
    refreshSessionUser,
    verifyCsrf
} = require('./middleware/auth');

const feedbackRoutes = require('./routes/feedback');
const authRoutes = require('./routes/auth');
const staffRoutes = require('./routes/staff');
const userRoutes = require('./routes/user');

const app = express();
if (process.env.TRUST_PROXY === 'true' || process.env.VERCEL === '1') {
    app.set('trust proxy', 1);
}

app.disable('x-powered-by');
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Helpers that every page can use
app.locals.fmtDate = helpers.fmtDate;
app.locals.formatRef = helpers.formatRef;
app.locals.roleLabel = helpers.roleLabel;
app.locals.statusClass = helpers.statusClass;
app.locals.firstName = helpers.firstName;
app.locals.initials = helpers.initials;
app.locals.icon = icon;
app.locals.DEPT_ROLES = DEPT_ROLES;

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
    throw new Error('SESSION_SECRET must be set to at least 32 characters in every environment.');
}

// Basic browser security headers
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (process.env.NODE_ENV === 'production') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
});

app.use(express.static(path.join(__dirname, 'public')));

// Health check for the host and the smoke test. It runs before the session
// middleware so it never creates a session, and it reports only ok/error.
app.get('/health', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        await db.pool.query('SELECT 1');
        res.status(200).json({ status: 'ok' });
    } catch (error) {
        console.error('Health check failed:', error.message);
        res.status(503).json({ status: 'error' });
    }
});

app.use(session({
    name: 'school_feedback.sid',
    secret: process.env.SESSION_SECRET,
    store: new pgSession({
        pool: db.pool,
        tableName: 'user_sessions',
        createTableIfMissing: true
    }),
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 1000 * 60 * 60 * 2
    }
}));

app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(express.json({ limit: '1mb' }));
app.use(refreshSessionUser);

// Values every page needs: who is logged in, one-time messages, form token
app.use((req, res, next) => {
    ensureCsrfToken(req);
    res.locals.user = req.session.user || null;
    res.locals.csrfToken = req.session.csrfToken || '';
    res.locals.currentUrl = req.originalUrl;
    res.locals.flash = req.session.flash || null;

    if (req.session.flash) {
        delete req.session.flash;
    }

    next();
});

app.use((req, res, next) => {
    if (req.is('multipart/form-data')) return next();
    verifyCsrf(req, res, next);
});

app.use('/feedback', feedbackRoutes);
app.use('/auth', authRoutes);
app.use('/staff', staffRoutes);
app.use('/user', userRoutes);

app.get('/', async (req, res) => {
    let stats = null;
    let categories = [];

    try {
        const [[totals], [cats]] = await Promise.all([
            db.query(
                `SELECT
                    COUNT(f.id) AS total,
                    SUM(CASE WHEN s.status_name = 'Resolved' THEN 1 ELSE 0 END) AS resolved
                 FROM feedback f
                 JOIN statuses s ON f.status_id = s.id`
            ),
            db.query('SELECT category_name FROM categories ORDER BY id ASC')
        ]);

        stats = {
            total: Number(totals[0].total) || 0,
            resolved: Number(totals[0].resolved) || 0
        };
        categories = cats;
    } catch (err) {
        // The home page should still open if the database is unavailable.
        console.error('Could not load home page statistics:', err.message);
    }

    res.render('index', { stats, categories });
});

app.use((req, res) => {
    res.status(404).render('error', {
        code: 404,
        title: 'Page not found',
        message: 'The page you are looking for does not exist or has moved.'
    });
});

// Any error thrown in a route ends up here
app.use((err, req, res, next) => {
    console.error(err);

    if (res.headersSent) {
        return next(err);
    }

    if (err.type === 'entity.too.large') {
        return res.status(413).render('error', {
            code: 413,
            title: 'Request too large',
            message: 'The submitted form or upload exceeds the allowed size.'
        });
    }

    if (
        err.code === 'LIMIT_FILE_SIZE' ||
        err.code === 'LIMIT_FILE_COUNT' ||
        err.code === 'LIMIT_UNEXPECTED_FILE' ||
        err.code === 'INVALID_FILE_TYPE'
    ) {
        return res.status(400).render('error', {
            code: 400,
            title: 'Invalid attachment',
            message: 'Attachments must use an allowed type and stay within the upload limits.'
        });
    }

    res.status(500).render('error', {
        code: 500,
        title: 'Something went wrong',
        message: 'We could not complete your request. Please try again in a moment.'
    });
});

const PORT = process.env.PORT || 3000;

/*if (require.main === module) {
    db.checkConnection();

    app.listen(PORT, () => {
        console.log(`Server running at http://localhost:${PORT}`);
    });
}*/

module.exports = app;
