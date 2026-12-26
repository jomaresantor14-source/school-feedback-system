const request = require('supertest');
const app = require('../app');
const db = require('../config/db');
const { csrfFrom, loginAs } = require('./helpers/session');

let feedbackId;
let categoryId;

beforeAll(async () => {
  const [rows] = await db.query('SELECT id, category_id FROM feedback WHERE reference_code = ?', ['TEST-REF-0007']);
  feedbackId = rows[0].id;
  categoryId = rows[0].category_id;
});

afterAll(async () => { await db.pool.end(); });

async function submit(description) {
  const student = await loginAs('s1@my.cspc.edu.ph');
  const _csrf = await csrfFrom(student, '/feedback/submit');
  return student.post('/feedback/submit')
    .field('_csrf', _csrf)
    .field('category_id', String(categoryId))
    .field('feedback_type', 'Feedback')
    .field('subject', 'Slow library wifi')
    .field('description', description);
}

describe('public pages', () => {
  it('opens the submit form', async () => {
    const res = await request(app).get('/feedback/submit');
    expect(res.status).toBe(200);
  });

  it('redirects an anonymous visitor to login', async () => {
    const res = await request(app).get('/feedback/my-submissions');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/auth/login');
  });
});

describe('submitting feedback', () => {
  it('saves a valid form and redirects with 303', async () => {
    const res = await submit('The wifi keeps disconnecting');
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe('/feedback/submitted');
  });

  it('rejects short details with 422 and keeps what was typed', async () => {
    const res = await submit('abc');
    expect(res.status).toBe(422);
    expect(res.text).toContain('Details must be at least 5 characters.');
    expect(res.text).toContain('Slow library wifi');
  });

  it('refuses a POST without a CSRF token', async () => {
    const res = await request(app).post('/feedback/submit').field('subject', 'No token');
    expect(res.status).toBe(403);
  });
});

describe('ownership and roles', () => {
  it('staff can open feedback for their own department', async () => {
    const staff = await loginAs('staff1@cspc.edu.ph');
    const res = await staff.get('/feedback/view/' + feedbackId);
    expect(res.status).toBe(200);
    expect(res.text).toContain('Broken water fountain');
  });

  it('staff from another department cannot open it', async () => {
    const staff = await loginAs('staff2@cspc.edu.ph');
    const res = await staff.get('/feedback/view/' + feedbackId);
    expect(res.status).toBe(404);
    expect(res.text).not.toContain('Broken water fountain');
  });

  it('a student is refused the admin page with 403', async () => {
    const student = await loginAs('s1@my.cspc.edu.ph');
    const res = await student.get('/feedback/admin');
    expect(res.status).toBe(403);
  });

  it('an admin can open the admin page', async () => {
    const admin = await loginAs('admin@cspc.edu.ph');
    const res = await admin.get('/feedback/admin');
    expect(res.status).toBe(200);
  });
});
