const bcrypt = require('bcrypt');
const { Client } = require('pg');

// Your PRACTICE Supabase project ID. Tests refuse to run on any other database.
const PRACTICE_ID = 'yurowziuphfkdiogwyyp';

module.exports = async function setup() {
  const url = process.env.DATABASE_URL || '';
  if (!url.includes(PRACTICE_ID)) {
    throw new Error('STOPPED: DATABASE_URL is not the practice project.');
  }

  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query(`TRUNCATE users, feedback, feedback_history, feedback_attachments,
      feedback_assignment_history, login_attempts, user_notifications, user_sessions
      RESTART IDENTITY CASCADE`);

    const { rows: [map] } = await client.query(
      'SELECT category_id, department_id FROM category_department_mappings ORDER BY category_id LIMIT 1');
    const { rows: [other] } = await client.query(
      'SELECT id FROM departments WHERE id <> $1 ORDER BY id LIMIT 1', [map.department_id]);

    const hash = await bcrypt.hash('test-password', 10);
    const addUser = async (email, name, role, departmentId) => {
      const { rows } = await client.query(
        `INSERT INTO users (full_name, email, password_hash, role, department_id, is_active, email_verified_at)
         VALUES ($1, $2, $3, $4, $5, TRUE, CURRENT_TIMESTAMP) RETURNING id`,
        [name, email, hash, role, departmentId]);
      return rows[0].id;
    };

    const s1 = await addUser('s1@my.cspc.edu.ph', 'Ana Reyes', 'user', null);
    await addUser('s2@my.cspc.edu.ph', 'Marco Villanueva', 'user', null);
    await addUser('admin@cspc.edu.ph', 'Test Admin', 'admin', null);
    await addUser('staff1@cspc.edu.ph', 'Liza Bautista', 'faculty', map.department_id);
    await addUser('staff2@cspc.edu.ph', 'Jun Ocampo', 'faculty', other.id);

    await client.query(
      `INSERT INTO feedback (reference_code, submitter_name, submitter_email, is_anonymous,
         category_id, feedback_type, subject, description, status_id, assigned_department_id, submitted_by)
       VALUES ('TEST-REF-0007', 'Ana Reyes', 's1@my.cspc.edu.ph', 0, $1, 'Feedback',
         'Broken water fountain', 'Second floor fountain is broken',
         (SELECT id FROM statuses WHERE status_name = 'Pending'), $2, $3)`,
      [map.category_id, map.department_id, s1]);
  } finally {
    await client.end();
  }
};
