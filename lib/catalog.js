'use strict';
// Product categories shared by the public, checkout and admin APIs.
const KINDS = Object.freeze(['vegetable', 'dairy', 'newspaper', 'eggs', 'chicken', 'mutton', 'cake']);
// Staples that can repeat on a Morning Pass.
const PASS_KINDS = Object.freeze(['vegetable', 'dairy', 'newspaper', 'eggs']);
module.exports = { KINDS, PASS_KINDS };
