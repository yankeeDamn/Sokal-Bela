'use strict';
// Validation for dated deliveries and surprise cake gifts.
const c = require('./neon-core');
const bill = require('./billing');

const MAX_DATES = 7;
const MAX_AHEAD_DAYS = 60;
const GIFT_SLOTS = Object.freeze(['07:00-09:00', '09:00-12:00', '12:00-16:00', '16:00-19:00', '19:00-21:00']);

function isoDate(value, min, max, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value) throw c.bad('Choose a valid ' + label + '.');
  if (value < min || value > max) throw c.bad('The ' + label + ' must be between ' + min + ' and ' + max + '.');
  return value;
}
// Returns null (deliver as before) or a sorted list of unique dates.
function deliveryDates(raw, today = bill.istToday()) {
  if (raw === undefined || raw === null || raw.type === 'next') return null;
  if (raw.type !== 'dates') throw c.bad('Weekly plans are set up as a Morning Pass.');
  if (!Array.isArray(raw.dates) || raw.dates.length < 1 || raw.dates.length > MAX_DATES)
    throw c.bad('Choose 1 to ' + MAX_DATES + ' delivery dates.');
  const max = bill.addDays(today, MAX_AHEAD_DAYS);
  return [...new Set(raw.dates.map(d => isoDate(d, today, max, 'delivery date')))].sort();
}
function gift(raw, today = bill.istToday()) {
  if (!raw || typeof raw !== 'object') throw c.bad('Enter the recipient details for the surprise cake.');
  if (!GIFT_SLOTS.includes(raw.timeSlot)) throw c.bad('Choose a delivery time slot for the gift.');
  return {
    recipientName: c.required(raw.recipientName, 120, 'Recipient name'),
    recipientPhone: c.phone(raw.recipientPhone),
    recipientAddress: c.required(raw.recipientAddress, 500, 'Recipient address'),
    recipientPincode: c.pin(raw.recipientPincode),
    cakeMessage: c.clean(raw.cakeMessage, 80),
    giftNote: c.clean(raw.giftNote, 300),
    // A surprise cake needs at least a day to prepare.
    deliveryDate: isoDate(raw.deliveryDate, bill.addDays(today, 1), bill.addDays(today, MAX_AHEAD_DAYS), 'gift delivery date'),
    timeSlot: raw.timeSlot
  };
}
function weekdays(raw) {
  if (!Array.isArray(raw) || !raw.length || raw.some(d => !Number.isInteger(d) || d < 0 || d > 6))
    throw c.bad('Choose at least one delivery day.');
  return [...new Set(raw)].sort();
}
module.exports = { MAX_DATES, MAX_AHEAD_DAYS, GIFT_SLOTS, deliveryDates, gift, weekdays };
