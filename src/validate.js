const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^03\d{9}$/;
const ROLES = ['admin', 'receptionist', 'trainer', 'member'];

export function validateLogin(f) {
  if (!EMAIL.test(f.email.trim())) return 'Enter a valid email address.';
  if (f.password.length < 6) return 'Password must be at least 6 characters.';
  return '';
}

// phone, email (optional), address: used by registration and by the member profile form
export function validateContact(f) {
  const errors = {};
  const phone = f.phone.replace(/[\s-]/g, '');
  const email = f.email.trim();
  const address = f.address.trim();
  if (!PHONE.test(phone)) errors.phone = 'Mobile must be 11 digits starting with 03 (example: 03001234567).';
  if (email && (email.length > 120 || !EMAIL.test(email))) errors.email = 'Email address is not valid.';
  if (address.length < 5 || address.length > 200) errors.address = 'Address must be 5-200 characters.';
  return { errors, clean: { phone, email, address } };
}

export function validateMember(f) {
  const c = validateContact(f);
  const errors = { ...c.errors };
  const name = f.name.trim();
  const digits = f.cnic.replace(/[\s-]/g, '');
  const health = f.health.trim();
  if (name.length < 2 || name.length > 80) errors.name = 'Name must be 2-80 characters.';
  if (!/^\d{13}$/.test(digits)) errors.cnic = 'CNIC must be 13 digits (example: 61101-1234567-1).';
  if (health.length > 300) errors.health = 'Health notes are limited to 300 characters.';
  if (!f.planId) errors.planId = 'Choose a membership plan.';
  if (!['cash', 'card', 'bank_transfer'].includes(f.method)) errors.method = 'Choose a payment method.';
  const cnic = `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
  return { errors, clean: { name, cnic, health, ...c.clean } };
}

export function validatePlan(f) {
  const errors = {};
  const id = f.planId.trim().toLowerCase();
  const name = f.name.trim();
  const days = Number(f.durationDays);
  const price = Number(f.price);
  const admissionFee = Number(f.admissionFee);
  if (!/^[a-z0-9-]{2,30}$/.test(id)) errors.planId = 'Plan ID: 2-30 letters, digits or dashes.';
  if (name.length < 2 || name.length > 40) errors.name = 'Plan name must be 2-40 characters.';
  if (!Number.isInteger(days) || days < 1 || days > 730) errors.days = 'Duration must be a whole number of days (1-730).';
  if (!Number.isFinite(price) || price < 0 || price > 1000000) errors.price = 'Price must be between 0 and 1,000,000.';
  if (!Number.isFinite(admissionFee) || admissionFee < 0 || admissionFee > 1000000) errors.fee = 'Admission fee must be between 0 and 1,000,000.';
  return { errors, clean: { id, data: { name, durationDays: days, price, admissionFee, active: f.active === 'on' } } };
}

export function validateUser(f) {
  const errors = {};
  const uid = f.uid.trim();
  const name = f.name.trim();
  const email = f.email.trim();
  const memberId = f.memberId.trim().toUpperCase();
  const maxMembers = Number(f.maxMembers);
  if (!/^[A-Za-z0-9]{20,128}$/.test(uid)) errors.uid = 'Paste the Auth UID from Firebase Authentication > Users.';
  if (name.length < 2 || name.length > 80) errors.name = 'Name must be 2-80 characters.';
  if (!EMAIL.test(email) || email.length > 120) errors.email = 'Enter a valid email address.';
  if (!ROLES.includes(f.role)) errors.role = 'Choose a role.';
  if (f.role === 'member' && !/^M-\d{5,}$/.test(memberId)) errors.memberId = 'Members need a member ID like M-00001.';
  if (f.role === 'trainer' && (!Number.isInteger(maxMembers) || maxMembers < 1 || maxMembers > 100)) errors.max = 'Max members must be 1-100.';
  const data = { email, name, role: f.role };
  if (f.role === 'member') data.memberId = memberId;
  if (f.role === 'trainer') data.maxMembers = maxMembers;
  return { errors, clean: { uid, data } };
}
