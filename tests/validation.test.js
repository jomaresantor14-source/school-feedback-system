const { validateFeedback } = require('../lib/feedbackValidation');

const good = { category_id: '1', feedback_type: 'Feedback', subject: 'Fountain', description: 'It is broken' };
const check = (change) => validateFeedback({ ...good, ...change });

describe('validateFeedback', () => {
  it('accepts a valid form', () => expect(check({})).toBeNull());

  it.each([
    ['4 characters', 'abcd', 'Details must be at least 5 characters.'],
    ['5 characters', 'abcde', null],
    ['5000 characters', 'x'.repeat(5000), null],
    ['5001 characters', 'x'.repeat(5001), 'Details must be 5000 characters or fewer.']
  ])('details with %s', (label, description, expected) => {
    expect(check({ description })).toBe(expected);
  });

  it.each([
    ['no category', { category_id: '' }],
    ['unknown type', { feedback_type: 'Rant' }],
    ['empty subject', { subject: '' }],
    ['subject of spaces', { subject: '     ' }],
    ['details of spaces', { description: '       ' }]
  ])('rejects %s', (label, change) => {
    expect(check(change)).toBe('Choose a type and category, then complete the subject and details.');
  });

  it('rejects a 201-character subject', () => {
    expect(check({ subject: 'x'.repeat(201) })).toBe('Subject must be 200 characters or fewer.');
  });

  it('accepts ñ and apostrophes', () => expect(check({ description: "Peñafrancia O'Brien" })).toBeNull());
});
