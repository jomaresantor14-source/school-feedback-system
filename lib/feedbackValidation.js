const { FEEDBACK_TYPES } = require('./constants');

const SUBJECT_MAX = 200;
const DESCRIPTION_MIN = 5;
const DESCRIPTION_MAX = 5000;

// Returns an error message, or null when the form is valid.
function validateFeedback(values = {}) {
  const subject = String(values.subject || '').trim();
  const description = String(values.description || '').trim();

  if (!values.category_id || !FEEDBACK_TYPES.includes(values.feedback_type) || !subject || !description) {
    return 'Choose a type and category, then complete the subject and details.';
  }
  if (subject.length > SUBJECT_MAX) return `Subject must be ${SUBJECT_MAX} characters or fewer.`;
  if (description.length < DESCRIPTION_MIN) return `Details must be at least ${DESCRIPTION_MIN} characters.`;
  if (description.length > DESCRIPTION_MAX) return `Details must be ${DESCRIPTION_MAX} characters or fewer.`;
  return null;
}

module.exports = { validateFeedback };
