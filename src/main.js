import './style.css';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db, configMissing } from './firebase.js';
import { esc, money, fmtDate, fmtDateTime, friendlyError } from './util.js';
import { validateLogin, validateMember, validateContact, validatePlan, validateUser } from './validate.js';
import * as api from './data.js';

const root = document.getElementById('app');
const METHODS = { cash: 'Cash', card: 'Card', bank_transfer: 'Bank transfer' };
const TABS = {
  admin: [['dashboard', 'Dashboard'], ['register', 'Register member'], ['members', 'Members'], ['payments', 'Payments'], ['setup', 'Setup']],
  receptionist: [['register', 'Register member'], ['members', 'Members'], ['payments', 'My payments']],
  trainer: [['mine', 'My members']],
  member: [['me', 'My membership']],
};
let me = null; // { uid, email, name, role, memberId?, maxMembers? }
let tab = '';

/* ---------- small helpers ---------- */
function say(text, ok = false) {
  const el = document.getElementById('msg');
  if (!el) return;
  el.textContent = text;
  el.className = text ? (ok ? 'msg ok' : 'msg err') : 'msg';
}
const badge = (m) => `<span class="badge ${api.memberStatus(m)}">${api.memberStatus(m)}</span>`;
const methodOptions = Object.entries(METHODS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
const discountField = () =>
  me.role === 'admin' ? '<label>Discount in PKR (admin approval)<input name="discount" type="number" min="0" step="1" value="0"></label>' : '';
const readDiscount = (form) =>
  me.role === 'admin' ? Math.max(0, Math.round(Number(form.elements.discount.value) || 0)) : 0;
const receiptHtml = (r) => `<section class="receipt"><h3>Receipt ${esc(r.receiptNo)}</h3>
  <p>Member: <b>${esc(r.memberName)}</b><br>Member ID: <b>${esc(r.memberId)}</b> (use this ID at check-in)</p>
  <table>
    <tr><td>Plan (${esc(r.type)})</td><td>${esc(r.planName)}</td></tr>
    <tr><td>Valid</td><td>${fmtDate(r.startDate)} to ${fmtDate(r.expiryDate)}</td></tr>
    <tr><td>Plan fee</td><td>${money(r.planPrice)}</td></tr>
    <tr><td>Admission fee</td><td>${money(r.admissionFee)}</td></tr>
    <tr><td>Discount</td><td>${money(r.discount)}</td></tr>
    <tr><td><b>Paid by ${esc(METHODS[r.method])}</b></td><td><b>${money(r.total)}</b></td></tr>
  </table>
  <button class="small no-print" onclick="window.print()">Print receipt</button></section>`;

/* ---------- login, logout, session ---------- */
function showLogin() {
  root.innerHTML = `<main class="card narrow"><h1>Iron Peak Gym</h1>
    <p class="muted">Sign in with your staff or member account.</p>
    <form id="login" novalidate>
      <label>Email<input name="email" type="email" autocomplete="username"></label>
      <label>Password<input name="password" type="password" autocomplete="current-password"></label>
      <button>Log in</button>
    </form><div id="msg" class="msg" role="alert"></div></main>`;
  document.getElementById('login').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    const problem = validateLogin(f);
    if (problem) return say(problem);
    try {
      say('');
      await signInWithEmailAndPassword(auth, f.email.trim(), f.password);
    } catch (e) {
      say(friendlyError(e));
    }
  };
}

function blocked(text) {
  root.innerHTML = `<main class="card narrow"><h1>Iron Peak Gym</h1><p>${esc(text)}</p><button id="out">Log out</button></main>`;
  document.getElementById('out').onclick = () => signOut(auth);
}

function shell() {
  root.innerHTML = `<header class="bar"><strong>Iron Peak Gym</strong>
    <span class="muted">${esc(me.name)} · ${esc(me.role)}</span><button id="out" class="ghost">Log out</button></header>
    <nav>${TABS[me.role].map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</nav>
    <div id="msg" class="msg" role="alert"></div><main id="view" class="card"></main>`;
  document.getElementById('out').onclick = () => signOut(auth);
  document.querySelectorAll('nav button').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; shell(); }));
  const views = { dashboard, register, members, payments, setup, mine, me: myMembership };
  const view = document.getElementById('view');
  views[tab](view).catch((e) => say(friendlyError(e)));
}

if (configMissing) {
  root.innerHTML = `<main class="card narrow"><h1>Setup needed</h1>
    <p>Copy <code>.env.example</code> to <code>.env.local</code>, fill in the <code>VITE_FIREBASE_*</code> values, then restart <code>npm run dev</code>.</p></main>`;
} else {
  onAuthStateChanged(auth, async (user) => {
    if (!user) { me = null; return showLogin(); }
    try {
      const snap = await getDoc(doc(db, 'users', user.uid));
      if (!snap.exists() || !TABS[snap.data().role]) {
        return blocked('Your account has no role yet. Ask the gym admin to assign one.');
      }
      me = { uid: user.uid, ...snap.data() };
      tab = TABS[me.role][0][0];
      shell();
    } catch (e) {
      blocked(friendlyError(e));
    }
  });
}

/* ---------- Register member (main workflow) ---------- */
async function register(view) {
  const [plans, trainers] = await Promise.all([api.listPlans(true), api.listTrainers()]);
  if (!plans.length) {
    view.innerHTML = `<p>No active membership plans yet. ${me.role === 'admin' ? 'Open Setup and add plans or load demo data.' : 'Ask the admin to add plans.'}</p>`;
    return;
  }
  view.innerHTML = `<h2>Register new member</h2>
    <form id="reg" class="grid" novalidate>
      <label>Full name<input name="name" maxlength="80"></label>
      <label>Mobile (03XXXXXXXXX)<input name="phone" inputmode="numeric"></label>
      <label>CNIC (61101-1234567-1)<input name="cnic"></label>
      <label>Email (optional)<input name="email" type="email"></label>
      <label class="wide">Address<input name="address" maxlength="200"></label>
      <label class="wide">Health notes (optional)<textarea name="health" rows="2" maxlength="300"></textarea></label>
      <label>Plan<select name="planId">${plans.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} - ${money(p.price)} / ${p.durationDays} days</option>`).join('')}</select></label>
      <label>Trainer (optional)<select name="trainerId"><option value="">None</option>${trainers.map((t) => `<option value="${esc(t.uid)}">${esc(t.name)}</option>`).join('')}</select></label>
      <label>Payment method<select name="method">${methodOptions}</select></label>
      ${discountField()}
      <p id="fee" class="wide fee"></p>
      <button class="wide">Record payment and register</button>
    </form><div id="receipt"></div>`;

  const form = view.querySelector('#reg');
  const btn = form.querySelector('button');
  const planOf = () => plans.find((p) => p.id === form.elements.planId.value);
  const fee = () => {
    const p = planOf();
    const d = readDiscount(form);
    document.getElementById('fee').textContent =
      `Plan ${money(p.price)} + admission ${money(p.admissionFee)} - discount ${money(d)} = ${money(p.price + p.admissionFee - d)}`;
  };
  form.oninput = fee;
  fee();

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    const { errors, clean } = validateMember(f);
    const plan = planOf();
    const discount = readDiscount(form);
    if (discount > plan.price) errors.discount = 'Discount cannot be more than the plan price.';
    if (Object.keys(errors).length) return say(Object.values(errors).join(' '));
    btn.disabled = true;
    try {
      const r = await api.registerMember({
        clean, plan, method: f.method, discount, trainer: trainers.find((t) => t.uid === f.trainerId) || null,
      });
      say(`Registered ${r.memberId}. Receipt ${r.receiptNo} saved. (Welcome SMS/email needs a backend; see README.)`, true);
      view.querySelector('#receipt').innerHTML = receiptHtml(r);
      form.reset();
      fee();
    } catch (e) {
      say(friendlyError(e));
    } finally {
      btn.disabled = false;
    }
  };
}

/* ---------- Members: check-in and renewal ---------- */
async function members(view) {
  const [list, plans] = await Promise.all([api.listMembers(), api.listPlans(true)]);
  view.innerHTML = `<h2>Members</h2>
    <form id="ci" class="row"><input name="memberId" placeholder="Scan or type member ID, e.g. M-00001"><button>Check in</button></form>
    <div id="renew"></div><div id="receipt"></div>
    <table><thead><tr><th>ID</th><th>Name</th><th>Phone</th><th>Plan</th><th>Expires</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.map((m) => `<tr><td>${esc(m.memberId)}</td><td>${esc(m.name)}</td><td>${esc(m.phone)}</td><td>${esc(m.planName)}</td>
      <td>${fmtDate(m.expiryDate)}</td><td>${badge(m)}</td><td><button class="small" data-renew="${esc(m.memberId)}">Renew</button></td></tr>`).join('')
      || '<tr><td colspan="7">No members yet. Use Register member.</td></tr>'}
    </tbody></table>`;

  view.querySelector('#ci').onsubmit = async (ev) => {
    ev.preventDefault();
    const id = ev.target.elements.memberId.value.trim().toUpperCase();
    if (!/^M-\d{5,}$/.test(id)) return say('Enter a valid member ID such as M-00001.');
    try {
      const m = await api.checkIn(id);
      say(`${m.name} checked in.`, true);
      ev.target.reset();
    } catch (e) {
      say(friendlyError(e));
    }
  };
  view.querySelectorAll('[data-renew]').forEach((b) => (b.onclick = () =>
    renewPanel(list.find((m) => m.memberId === b.dataset.renew), plans, view)));
}

function renewPanel(m, plans, view) {
  const box = view.querySelector('#renew');
  box.innerHTML = `<form id="rn" class="grid" novalidate>
    <h3 class="wide">Renew ${esc(m.name)} (${esc(m.memberId)})</h3>
    <label>Plan<select name="planId">${plans.map((p) => `<option value="${esc(p.id)}" ${p.id === m.planId ? 'selected' : ''}>${esc(p.name)} - ${money(p.price)}</option>`).join('')}</select></label>
    <label>Payment method<select name="method">${methodOptions}</select></label>
    ${discountField()}
    <p id="rfee" class="wide fee"></p><button class="wide">Record payment and renew</button></form>`;
  const form = box.querySelector('#rn');
  const planOf = () => plans.find((p) => p.id === form.elements.planId.value);
  const fee = () => {
    document.getElementById('rfee').textContent = `Total: ${money(planOf().price - readDiscount(form))}`;
  };
  form.oninput = fee;
  fee();
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const plan = planOf();
    const discount = readDiscount(form);
    if (discount > plan.price) return say('Discount cannot be more than the plan price.');
    try {
      const r = await api.renewMember({ member: m, plan, method: form.elements.method.value, discount });
      await members(view);
      view.querySelector('#receipt').innerHTML = receiptHtml(r);
      say(`Renewed ${m.memberId}. Receipt ${r.receiptNo} saved.`, true);
    } catch (e) {
      say(friendlyError(e));
    }
  };
}

/* ---------- Payments and refunds ---------- */
async function payments(view) {
  const isAdmin = me.role === 'admin';
  const [list, refunded] = await Promise.all([api.listPayments(me), isAdmin ? api.listRefunds() : new Set()]);
  view.innerHTML = `<h2>${isAdmin ? 'Payments' : 'My payments'}</h2>
    <p class="muted">Saved payments cannot be edited or deleted. ${isAdmin ? 'Only an admin can refund; every refund is logged.' : ''}</p>
    <table><thead><tr><th>Receipt</th><th>Date</th><th>Member</th><th>Plan</th><th>Method</th><th>Total</th><th></th></tr></thead><tbody>
    ${list.map((p) => `<tr><td>${esc(p.receiptNo)}</td><td>${fmtDateTime(p.createdAt)}</td><td>${esc(p.memberName)} (${esc(p.memberId)})</td>
      <td>${esc(p.planName)} · ${esc(p.type)}</td><td>${esc(METHODS[p.method])}</td><td>${money(p.total)}</td>
      <td>${refunded.has(p.receiptNo) ? '<span class="badge expired">refunded</span>' : isAdmin ? `<button class="small" data-refund="${esc(p.receiptNo)}">Refund</button>` : ''}</td></tr>`).join('')
      || '<tr><td colspan="7">No payments yet.</td></tr>'}
    </tbody></table>`;
  view.querySelectorAll('[data-refund]').forEach((b) => (b.onclick = async () => {
    const p = list.find((x) => x.receiptNo === b.dataset.refund);
    const reason = (prompt(`Refund ${money(p.total)} for receipt ${p.receiptNo}? Enter the reason (3-200 characters):`) || '').trim();
    if (!reason) return;
    if (reason.length < 3 || reason.length > 200) return say('The reason must be 3-200 characters.');
    try {
      await api.refundPayment(p, reason);
      await payments(view);
      say(`Refund for ${p.receiptNo} recorded and logged.`, true);
    } catch (e) {
      say(friendlyError(e));
    }
  }));
}

/* ---------- Admin dashboard ---------- */
async function dashboard(view) {
  const s = await api.stats();
  const cards = [['Members', s.total], ['Active', s.active], ['Expiring in 7 days', s.expiring], ['Expired', s.expired],
    ['Check-ins today', s.today], ['Net revenue', money(s.revenue)]];
  view.innerHTML = `<h2>Dashboard</h2>
    <div class="stats">${cards.map(([k, v]) => `<div class="stat"><span>${k}</span><b>${esc(v)}</b></div>`).join('')}</div>
    <h3>Renewal reminders (expiring within 7 days)</h3>
    <table><thead><tr><th>ID</th><th>Name</th><th>Phone</th><th>Expires</th></tr></thead><tbody>
    ${s.expiringList.map((m) => `<tr><td>${esc(m.memberId)}</td><td>${esc(m.name)}</td><td>${esc(m.phone)}</td><td>${fmtDate(m.expiryDate)}</td></tr>`).join('')
      || '<tr><td colspan="4">Nobody is about to expire.</td></tr>'}
    </tbody></table>
    <p class="muted">Net revenue = payments minus refunds (latest 1000 records).</p>`;
}

/* ---------- Admin setup: plans, roles, demo data ---------- */
async function setup(view) {
  const [plans, users] = await Promise.all([api.listPlans(false), api.listUsers()]);
  view.innerHTML = `<h2>Membership plans</h2>
    <table><thead><tr><th>ID</th><th>Name</th><th>Days</th><th>Price</th><th>Admission</th><th>Active</th></tr></thead><tbody>
    ${plans.map((p) => `<tr><td>${esc(p.id)}</td><td>${esc(p.name)}</td><td>${p.durationDays}</td><td>${money(p.price)}</td><td>${money(p.admissionFee)}</td><td>${p.active ? 'yes' : 'no'}</td></tr>`).join('')
      || '<tr><td colspan="6">No plans yet.</td></tr>'}
    </tbody></table>
    <form id="pf" class="grid" novalidate>
      <label>Plan ID (existing ID = update)<input name="planId" placeholder="monthly"></label>
      <label>Name<input name="name"></label>
      <label>Duration (days)<input name="durationDays" type="number" value="30"></label>
      <label>Price (PKR)<input name="price" type="number" value="0"></label>
      <label>Admission fee (PKR)<input name="admissionFee" type="number" value="0"></label>
      <label class="check"><input name="active" type="checkbox" checked> Active</label>
      <button class="wide">Save plan</button>
    </form>
    <h2>User roles</h2>
    <table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Member ID</th><th>Auth UID</th></tr></thead><tbody>
    ${users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${esc(u.role)}</td><td>${esc(u.memberId || '')}</td><td>${esc(u.id)}</td></tr>`).join('')}
    </tbody></table>
    <form id="uf" class="grid" novalidate>
      <label>Auth UID (Firebase Authentication &gt; Users)<input name="uid"></label>
      <label>Name<input name="name"></label>
      <label>Email<input name="email" type="email"></label>
      <label>Role<select name="role"><option>receptionist</option><option>trainer</option><option>member</option><option>admin</option></select></label>
      <label>Member ID (members only)<input name="memberId" placeholder="M-00001"></label>
      <label>Max members (trainers only)<input name="maxMembers" type="number" value="20"></label>
      <button class="wide">Save role</button>
    </form>
    <h2>Demo data</h2>
    <p class="muted">Adds 3 plans and 2 fictional members (skipped if they already exist).</p>
    <button id="seed">Load demo data</button>`;

  view.querySelector('#pf').onsubmit = async (ev) => {
    ev.preventDefault();
    const { errors, clean } = validatePlan(Object.fromEntries(new FormData(ev.target)));
    if (Object.keys(errors).length) return say(Object.values(errors).join(' '));
    try { await api.savePlan(clean); await setup(view); say(`Plan ${clean.id} saved.`, true); } catch (e) { say(friendlyError(e)); }
  };
  view.querySelector('#uf').onsubmit = async (ev) => {
    ev.preventDefault();
    const { errors, clean } = validateUser(Object.fromEntries(new FormData(ev.target)));
    if (Object.keys(errors).length) return say(Object.values(errors).join(' '));
    try { await api.saveUser(clean); await setup(view); say('Role saved.', true); } catch (e) { say(friendlyError(e)); }
  };
  view.querySelector('#seed').onclick = async () => {
    try { const n = await api.seedDemo(); await setup(view); say(`Demo data loaded (${n} new members).`, true); } catch (e) { say(friendlyError(e)); }
  };
}

/* ---------- Trainer ---------- */
async function mine(view) {
  const list = await api.listAssigned(me.uid);
  view.innerHTML = `<h2>My members</h2>
    <table><thead><tr><th>ID</th><th>Name</th><th>Plan</th><th>Expires</th><th>Status</th><th>Health notes</th></tr></thead><tbody>
    ${list.map((m) => `<tr><td>${esc(m.memberId)}</td><td>${esc(m.name)}</td><td>${esc(m.planName)}</td><td>${fmtDate(m.expiryDate)}</td><td>${badge(m)}</td><td>${esc(m.health)}</td></tr>`).join('')
      || '<tr><td colspan="6">No members are assigned to you yet.</td></tr>'}
    </tbody></table>`;
}

/* ---------- Member self-service ---------- */
async function myMembership(view) {
  if (!me.memberId) { view.innerHTML = '<p>Your login is not linked to a member record yet. Please ask the front desk.</p>'; return; }
  const [m, pays, att] = await Promise.all([api.getMember(me.memberId), api.listMemberPayments(me.memberId), api.listMemberAttendance(me.memberId)]);
  if (!m) { view.innerHTML = '<p>Member record not found. Please ask the front desk.</p>'; return; }
  const days = Math.ceil((m.expiryDate.toMillis() - Date.now()) / 86400000);
  const note = days <= 0 ? 'Your membership has expired. Check-in is blocked until you renew at the front desk.'
    : days <= 7 ? `Reminder: your membership expires in ${days} day(s). Please renew at the front desk.` : '';
  view.innerHTML = `<h2>${esc(m.name)} (${esc(m.memberId)})</h2>
    <p>${badge(m)} ${esc(m.planName)} plan, valid ${fmtDate(m.startDate)} to ${fmtDate(m.expiryDate)}</p>
    ${note ? `<p class="msg err">${esc(note)}</p>` : ''}
    <h3>My details</h3>
    <form id="pf" class="grid" novalidate>
      <label>Mobile<input name="phone" value="${esc(m.phone)}"></label>
      <label>Email<input name="email" type="email" value="${esc(m.email)}"></label>
      <label class="wide">Address<input name="address" value="${esc(m.address)}"></label>
      <button class="wide">Save my details</button>
    </form>
    <h3>Payment history</h3>
    <table><tbody>${pays.map((p) => `<tr><td>${esc(p.receiptNo)}</td><td>${fmtDateTime(p.createdAt)}</td><td>${esc(p.planName)} · ${esc(p.type)}</td><td>${money(p.total)}</td></tr>`).join('') || '<tr><td>No payments yet.</td></tr>'}</tbody></table>
    <h3>Recent attendance</h3>
    <table><tbody>${att.map((a) => `<tr><td>${esc(a.date)}</td><td>${fmtDateTime(a.checkedInAt)}</td></tr>`).join('') || '<tr><td>No visits yet.</td></tr>'}</tbody></table>`;
  view.querySelector('#pf').onsubmit = async (ev) => {
    ev.preventDefault();
    const { errors, clean } = validateContact(Object.fromEntries(new FormData(ev.target)));
    if (Object.keys(errors).length) return say(Object.values(errors).join(' '));
    try { await api.updateContact(me.memberId, clean); say('Your details were saved.', true); } catch (e) { say(friendlyError(e)); }
  };
}
