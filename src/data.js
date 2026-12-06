import { auth, db } from './firebase.js';
import {
  collection, doc, getDoc, getDocs, limit, orderBy, query, runTransaction,
  serverTimestamp, setDoc, Timestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import { fmtDate } from './util.js';

const DAY = 86400000;
const pad = (n, w) => String(n).padStart(w, '0');
const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
export const todayStr = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD

// Status is derived from the expiry date, so it can never be out of date.
export function memberStatus(m) {
  const left = m.expiryDate.toMillis() - Date.now();
  return left <= 0 ? 'expired' : left <= 7 * DAY ? 'expiring' : 'active';
}

/* ---------- reads ---------- */
export async function listPlans(onlyActive) {
  const list = rows(await getDocs(collection(db, 'plans')));
  return list.filter((p) => !onlyActive || p.active).sort((a, b) => a.durationDays - b.durationDays);
}
export const listUsers = async () => rows(await getDocs(collection(db, 'users')));
export async function listTrainers() {
  const snap = await getDocs(query(collection(db, 'users'), where('role', '==', 'trainer')));
  return rows(snap).map((t) => ({ ...t, uid: t.id }));
}
export const listMembers = async () =>
  rows(await getDocs(query(collection(db, 'members'), orderBy('createdAt', 'desc'), limit(200))));
export const listAssigned = async (uid) =>
  rows(await getDocs(query(collection(db, 'members'), where('trainerId', '==', uid))));
export async function getMember(id) {
  const snap = await getDoc(doc(db, 'members', id));
  return snap.exists() ? snap.data() : null;
}
export async function listPayments(user) {
  const col = collection(db, 'payments');
  const q = user.role === 'admin'
    ? query(col, orderBy('createdAt', 'desc'), limit(100))
    : query(col, where('createdBy', '==', user.uid), orderBy('createdAt', 'desc'), limit(50));
  return rows(await getDocs(q));
}
export const listMemberPayments = async (id) =>
  rows(await getDocs(query(collection(db, 'payments'), where('memberId', '==', id), orderBy('createdAt', 'desc'), limit(50))));
export const listMemberAttendance = async (id) =>
  rows(await getDocs(query(collection(db, 'attendance'), where('memberId', '==', id), orderBy('checkedInAt', 'desc'), limit(30))));
export async function listRefunds() {
  const snap = await getDocs(query(collection(db, 'refunds'), limit(1000)));
  return new Set(snap.docs.map((d) => d.id));
}

export async function stats() {
  const [ms, ps, rs, as] = await Promise.all([
    getDocs(query(collection(db, 'members'), limit(1000))),
    getDocs(query(collection(db, 'payments'), limit(1000))),
    getDocs(query(collection(db, 'refunds'), limit(1000))),
    getDocs(query(collection(db, 'attendance'), where('date', '==', todayStr()))),
  ]);
  const members = ms.docs.map((d) => d.data());
  const count = (s) => members.filter((m) => memberStatus(m) === s).length;
  const sum = (snap, f) => snap.docs.reduce((t, d) => t + d.data()[f], 0);
  return {
    total: members.length,
    expired: count('expired'),
    expiring: count('expiring'),
    active: members.length - count('expired'),
    today: as.size,
    revenue: sum(ps, 'total') - sum(rs, 'amount'),
    expiringList: members.filter((m) => memberStatus(m) === 'expiring'),
  };
}

/* ---------- admin writes ---------- */
export const savePlan = ({ id, data }) => setDoc(doc(db, 'plans', id), data);
export const saveUser = ({ uid, data }) => setDoc(doc(db, 'users', uid), data);
export const updateContact = (memberId, clean) => updateDoc(doc(db, 'members', memberId), clean);

/* ---------- payments ---------- */
function paymentDoc({ receiptNo, memberId, name, plan, type, method, discount }) {
  const admissionFee = type === 'registration' ? plan.admissionFee : 0;
  return {
    receiptNo, memberId, memberName: name, planId: plan.id, planName: plan.name, type,
    planPrice: plan.price, admissionFee, discount,
    total: plan.price + admissionFee - discount, method,
    createdBy: auth.currentUser.uid, createdAt: serverTimestamp(),
  };
}

// MAIN WORKFLOW: register member + record payment + issue receipt, all in one transaction.
export async function registerMember({ clean, plan, method, discount, trainer }) {
  const dup = await getDocs(query(collection(db, 'members'), where('cnic', '==', clean.cnic), limit(1)));
  if (!dup.empty) throw new Error(`A member with this CNIC already exists (${dup.docs[0].id}). Renew that member instead.`);
  if (trainer) {
    const max = trainer.maxMembers || 20;
    const used = (await getDocs(query(collection(db, 'members'), where('trainerId', '==', trainer.uid)))).size;
    if (used >= max) throw new Error(`${trainer.name} already has ${used} members (limit ${max}). Choose another trainer.`);
  }
  const now = Timestamp.now();
  const expiry = Timestamp.fromMillis(now.toMillis() + plan.durationDays * DAY);

  return runTransaction(db, async (tx) => {
    const mCounter = doc(db, 'counters', 'members');
    const rCounter = doc(db, 'counters', 'receipts');
    const [mSnap, rSnap] = await Promise.all([tx.get(mCounter), tx.get(rCounter)]);
    const mNum = mSnap.exists() ? mSnap.data().next : 1;
    const rNum = rSnap.exists() ? rSnap.data().next : 1;
    const memberId = 'M-' + pad(mNum, 5);
    const receiptNo = 'R-' + pad(rNum, 6);
    const pay = paymentDoc({ receiptNo, memberId, name: clean.name, plan, type: 'registration', method, discount });

    tx.set(mCounter, { next: mNum + 1 });
    tx.set(rCounter, { next: rNum + 1 });
    tx.set(doc(db, 'members', memberId), {
      memberId, ...clean, planId: plan.id, planName: plan.name, startDate: now, expiryDate: expiry,
      trainerId: trainer ? trainer.uid : '', lastReceiptNo: receiptNo,
      createdBy: auth.currentUser.uid, createdAt: serverTimestamp(),
    });
    tx.set(doc(db, 'payments', receiptNo), pay);
    return { ...pay, startDate: now, expiryDate: expiry, createdAt: now };
  });
}

// Renewal repeats the same payment process. Allowed only in the last 7 days or after expiry.
export async function renewMember({ member, plan, method, discount }) {
  const mRef = doc(db, 'members', member.memberId);
  const rCounter = doc(db, 'counters', 'receipts');
  const now = Timestamp.now();

  return runTransaction(db, async (tx) => {
    const [mSnap, rSnap] = await Promise.all([tx.get(mRef), tx.get(rCounter)]);
    if (!mSnap.exists()) throw new Error('Member not found.');
    const cur = mSnap.data();
    const left = cur.expiryDate.toMillis() - now.toMillis();
    if (left > 7 * DAY) {
      throw new Error(`Membership is active until ${fmtDate(cur.expiryDate)}. Renewal opens 7 days before expiry.`);
    }
    const startMs = left > 0 ? cur.expiryDate.toMillis() : now.toMillis();
    const start = Timestamp.fromMillis(startMs);
    const expiry = Timestamp.fromMillis(startMs + plan.durationDays * DAY);
    const rNum = rSnap.exists() ? rSnap.data().next : 1;
    const receiptNo = 'R-' + pad(rNum, 6);
    const pay = paymentDoc({ receiptNo, memberId: member.memberId, name: cur.name, plan, type: 'renewal', method, discount });

    tx.set(rCounter, { next: rNum + 1 });
    tx.update(mRef, { planId: plan.id, planName: plan.name, startDate: start, expiryDate: expiry, lastReceiptNo: receiptNo });
    tx.set(doc(db, 'payments', receiptNo), pay);
    return { ...pay, startDate: start, expiryDate: expiry, createdAt: now };
  });
}

// Only an admin can refund. The refund and an audit log entry are written together.
export async function refundPayment(pay, reason) {
  const uid = auth.currentUser.uid;
  const b = writeBatch(db);
  b.set(doc(db, 'refunds', pay.receiptNo), {
    receiptNo: pay.receiptNo, memberId: pay.memberId, amount: pay.total, reason,
    createdBy: uid, createdAt: serverTimestamp(),
  });
  b.set(doc(collection(db, 'auditLogs')), {
    action: 'refund', receiptNo: pay.receiptNo, memberId: pay.memberId, by: uid, reason, at: serverTimestamp(),
  });
  await b.commit();
}

/* ---------- attendance ---------- */
export async function checkIn(memberId) {
  const snap = await getDoc(doc(db, 'members', memberId));
  if (!snap.exists()) throw new Error(`No member with ID ${memberId}.`);
  const m = snap.data();
  if (m.expiryDate.toMillis() <= Date.now()) {
    throw new Error(`${m.name}'s membership expired on ${fmtDate(m.expiryDate)}. Renew it before check-in.`);
  }
  const date = todayStr();
  const ref = doc(db, 'attendance', `${memberId}_${date}`);
  if ((await getDoc(ref)).exists()) throw new Error(`${m.name} is already checked in today.`);
  await setDoc(ref, { memberId, memberName: m.name, date, checkedInAt: serverTimestamp(), markedBy: auth.currentUser.uid });
  return m;
}

/* ---------- demo data (fictional) ---------- */
export async function seedDemo() {
  const plans = [
    { id: 'monthly', name: 'Monthly', durationDays: 30, price: 5000, admissionFee: 2000, active: true },
    { id: 'quarterly', name: 'Quarterly', durationDays: 90, price: 13500, admissionFee: 2000, active: true },
    { id: 'yearly', name: 'Yearly', durationDays: 365, price: 48000, admissionFee: 0, active: true },
  ];
  for (const { id, ...data } of plans) await setDoc(doc(db, 'plans', id), data);

  const people = [
    { name: 'Ayesha Khan', phone: '03001234567', cnic: '61101-1234567-1', email: 'ayesha.demo@example.com', address: 'House 12, Street 4, Hayatabad, Peshawar', health: 'No known issues' },
    { name: 'Bilal Ahmed', phone: '03111234567', cnic: '61101-7654321-3', email: '', address: 'Flat 3, University Town, Peshawar', health: 'Mild asthma' },
  ];
  let added = 0;
  for (let i = 0; i < people.length; i++) {
    try {
      await registerMember({ clean: people[i], plan: plans[i], method: 'cash', discount: 0, trainer: null });
      added++;
    } catch (e) {
      if (!/already exists/.test(e.message)) throw e;
    }
  }
  return added;
}
