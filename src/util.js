export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const money = (n) => 'PKR ' + Number(n || 0).toLocaleString('en-PK');

export const fmtDate = (ts) =>
  ts && ts.toDate ? ts.toDate().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '-';

export const fmtDateTime = (ts) =>
  ts && ts.toDate ? ts.toDate().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '-';

const MESSAGES = {
  'auth/invalid-credential': 'Wrong email or password.',
  'auth/invalid-email': 'That email address is not valid.',
  'auth/user-disabled': 'This account has been disabled.',
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
  'auth/network-request-failed': 'Network error. Check your internet connection.',
  'permission-denied': 'Not allowed: your role or the gym business rules do not permit this action.',
  'failed-precondition': 'Firestore needs an index for this query. Deploy firestore.indexes.json and wait for it to build (see README).',
  aborted: 'Someone else changed the same data. Please try again.',
  unavailable: 'Cannot reach Firestore. Check your internet connection.',
};

export function friendlyError(err) {
  return MESSAGES[err && err.code] || (err && err.message) || 'Something went wrong.';
}
