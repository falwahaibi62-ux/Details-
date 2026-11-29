/**
 * Wathek - Financial & Operations Reports Module
 *
 * - The report period is date-only (From / To are inclusive, time of day and time zone are ignored).
 * - The Reports page has its own filter; it no longer shares state with the Jobs page filter.
 * - Total Expenses = Diesel + Hotel + Warehouse + Truck Rentals (inside the selected period).
 * - Summary view, Detailed view and the PDF are all built from the same filtered data.
 */
(function () {
    'use strict';

    const RENTALS_KEY = 'movepro_private_truck_rentals';
    const WAREHOUSE_KEY = 'movepro_warehouse_records';

    // ==========================================
    // 1. BASIC HELPERS
    // ==========================================
    const $ = (id) => document.getElementById(id);

    function esc(value) {
        return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, (c) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }

    // First number inside a text: "$3,795" -> 3795, "500 Cash" -> 500, "-" -> 0
    function firstNumber(text) {
        const m = String(text === null || text === undefined ? '' : text).match(/\d[\d,]*(?:\.\d+)?/);
        return m ? (parseFloat(m[0].replace(/,/g, '')) || 0) : 0;
    }

    function parseMoney(value) {
        if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
        return firstNumber(value);
    }

    const fmt = (value) => Math.round(parseMoney(value)).toLocaleString('en-US');
    const money = (value) => '$' + fmt(value);

    // "150 Cash + 100 Zelle" -> 250
    function sumPlusSeparated(text) {
        const raw = String(text === null || text === undefined ? '' : text).trim();
        if (!raw || raw === '-' || raw === '---') return 0;
        return raw.split('+').reduce((sum, part) => sum + firstNumber(part), 0);
    }

    // Helpers / Drivers: "2 (400)" -> 400, "400" -> 400, "-" -> 0
    function laborCost(text) {
        const raw = String(text === null || text === undefined ? '' : text).trim();
        if (!raw || raw === '-') return 0;
        const inBrackets = raw.match(/\(\s*(\d[\d,]*(?:\.\d+)?)\s*\)/);
        if (inBrackets) return parseFloat(inBrackets[1].replace(/,/g, '')) || 0;
        return firstNumber(raw);
    }

    // ==========================================
    // 2. DATE HANDLING (date only, never time)
    // ==========================================
    function makeKey(y, m, d) {
        const yy = Number(y), mm = Number(m), dd = Number(d);
        if (!(yy >= 1900 && yy <= 2200 && mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31)) return '';
        return yy + '-' + String(mm).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
    }

    // Any stored date -> "YYYY-MM-DD" (or '' when it cannot be read).
    // Supports YYYY-MM-DD (a time part is ignored) and M/D/YYYY (D/M/YYYY when the first number is above 12).
    function toDateKey(value) {
        if (value === null || value === undefined) return '';
        const s = String(value).trim();
        if (!s) return '';
        let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (m) return makeKey(m[1], m[2], m[3]);
        m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})/);
        if (m) {
            const a = Number(m[1]), b = Number(m[2]);
            return (a > 12 && b <= 12) ? makeKey(m[3], b, a) : makeKey(m[3], a, b);
        }
        return '';
    }

    function parseLocalDate(value) {
        const key = toDateKey(value);
        if (!key) return null;
        const p = key.split('-').map(Number);
        return new Date(p[0], p[1] - 1, p[2], 0, 0, 0, 0);
    }

    function niceDate(key) {
        const d = parseLocalDate(key);
        return d ? d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : key;
    }

    function periodText(start, end) {
        if (start && end) return niceDate(start) + '  \u2192  ' + niceDate(end);
        if (start) return 'From ' + niceDate(start);
        if (end) return 'Up to ' + niceDate(end);
        return 'All dates';
    }

    function inPeriod(dateValue, start, end) {
        if (!start && !end) return true;
        const key = toDateKey(dateValue);
        if (!key) return false;
        if (start && key < start) return false;
        if (end && key > end) return false;
        return true;
    }

    // ==========================================
    // 3. REPORT DATA (its own filter, its own state)
    // ==========================================
    function getFilters() {
        const startEl = $('reportStartDate');
        const endEl = $('reportEndDate');
        const typeEl = $('reportJobType');
        return {
            start: toDateKey(startEl ? startEl.value : ''),
            end: toDateKey(endEl ? endEl.value : ''),
            type: (typeEl && typeEl.value) || 'all'
        };
    }

    function readStored(key) {
        try {
            const parsed = JSON.parse(localStorage.getItem(key));
            return Array.isArray(parsed) ? parsed : [];
        } catch (e) {
            return [];
        }
    }

    const sourceJobs = () => (Array.isArray(window.masterJobs) ? window.masterJobs : []);
    const sourceRentals = () => (Array.isArray(window.currentTruckRentals) ? window.currentTruckRentals : readStored(RENTALS_KEY));
    const sourceWarehouse = () => (Array.isArray(window.currentWarehouseRecords) ? window.currentWarehouseRecords : readStored(WAREHOUSE_KEY));

    const jobNoOf = (j) => String(j.jobNo || j.job_no || j.job_number || '').trim();
    const jobTotalOf = (j) => parseMoney(j.total || j.total_amount || 0);
    const jobDateOf = (j) => j.date || j.job_date || '';
    const isDeliveryJob = (j) => jobNoOf(j).toLowerCase().includes('delivery');

    function matchesJobType(j, type) {
        if (type === 'all') return true;
        const delivery = isDeliveryJob(j) || String(j.route || '').toLowerCase().includes('delivery');
        return type === 'delivery' ? delivery : !delivery;
    }

    function getReportData() {
        const f = getFilters();
        return {
            start: f.start,
            end: f.end,
            type: f.type,
            jobs: sourceJobs().filter((j) => inPeriod(jobDateOf(j), f.start, f.end) && matchesJobType(j, f.type)),
            rentals: sourceRentals().filter((r) => inPeriod(r.date, f.start, f.end)),
            warehouse: sourceWarehouse().filter((w) => inPeriod(w.date, f.start, f.end))
        };
    }

    // Truck rental / warehouse field readers (the records come straight from Supabase)
    const rentalLabel = (r) => r.truckLabel || r.truck_label || r.truckNo || r.truck_no || r.label || r.name || '-';
    const rentalPaidBy = (r) => r.paidBy || r.paid_by || '-';
    const rentalPayType = (r) => String(r.paymentType || r.payment_type || r.paymentMethod || r.payment_method || '');
    const rentalDays = (r) => parseInt(String(r.days !== undefined && r.days !== null ? r.days : (r.Days || '0')).replace(/[^0-9]/g, ''), 10) || 0;
    const warehousePayType = (w) => String(w.paymentType || w.payment_type || w.paymentMethod || w.payment_method || '');

    // ==========================================
    // 4. PAYMENT TEXT PARSING
    // ==========================================
    const METHOD_PATTERNS = [
        ['CashApp', /(^|[^a-z])cashapp([^a-z]|$)/],
        ['Cash', /(^|[^a-z])cash([^a-z]|$)/],
        ['Zelle', /(^|[^a-z])zelle([^a-z]|$)/],
        ['PMO', /(^|[^a-z])pmo([^a-z]|$)/],
        ['BC', /(^|[^a-z])bc([^a-z]|$)/],
        ['PC', /(^|[^a-z])pc([^a-z]|$)/],
        ['CC', /(^|[^a-z])(cc|card)([^a-z]|$)/],
        ['WT', /(^|[^a-z])wt([^a-z]|$)/]
    ];

    function detectMethod(text) {
        const lower = String(text === null || text === undefined ? '' : text).toLowerCase();
        for (let i = 0; i < METHOD_PATTERNS.length; i++) {
            if (METHOD_PATTERNS[i][1].test(lower)) return METHOD_PATTERNS[i][0];
        }
        return 'Unspecified';
    }

    // "500 Cash, 300 Zelle" -> [{amount:500, method:'Cash'}, {amount:300, method:'Zelle'}]
    // A comma between digits ("1,200 Cash") is a thousands separator, not an entry separator.
    function parsePaymentEntries(text) {
        const raw = String(text === null || text === undefined ? '' : text).trim();
        if (!raw || raw === '-' || raw === '---' || raw.toUpperCase() === 'NULL') return [];
        return raw
            .split(/,(?!\d{3}(?:\D|$))|\//)
            .map((p) => p.trim())
            .filter(Boolean)
            .map((p) => ({ amount: firstNumber(p), method: detectMethod(p) }))
            .filter((e) => e.amount > 0);
    }

    // ==========================================
    // 5. SUMMARY NUMBERS
    // ==========================================
    // What kind of job number ended up under "Other" (used for the description under the Other column)
    const OTHER_KINDS = ['Numeric-only', 'Storage/Warehouse', 'Cancel', 'Continue', 'Named', 'Blank'];
    function otherKindOf(jobNo) {
        const t = String(jobNo || '').trim().toLowerCase();
        if (!t) return 'Blank';
        if (t.includes('cancel')) return 'Cancel';
        if (t.includes('storage') || t.includes('warehouse')) return 'Storage/Warehouse';
        if (t.includes('continu')) return 'Continue';
        if (/^[0-9]+$/.test(t)) return 'Numeric-only';
        return 'Named';
    }
    function otherKindsText(kinds) {
        return OTHER_KINDS.filter((k) => kinds[k]).map((k) => k + ' ' + kinds[k]).join(' · ');
    }

    function computeSummary(data) {
        const s = {
            jobs: data.jobs.length,
            deliveries: 0,
            deliveryCollections: 0, // money received on delivery jobs (Dest Balance); deliveries have no Total, so no Foreman 10%
            revenue: 0,
            diesel: 0,
            hotel: 0,
            breakdown: { G: { n: 0, rev: 0 }, C: { n: 0, rev: 0 }, P: { n: 0, rev: 0 }, T: { n: 0, rev: 0 }, Other: { n: 0, rev: 0, kinds: {} } },
            payments: { Cash: 0, Zelle: 0, CashApp: 0, PMO: 0, BC: 0, PC: 0, CC: 0, WT: 0, Unspecified: 0 },
            official: { foreman: 0, helpers: 0, drivers: 0, cashDiesel: 0, hotel: 0, cashPu: 0, cashDest: 0, pmoPu: 0, puZelle: 0, puPc: 0, puBc: 0, puOther: 0, destOther: 0, pmoDeliveries: 0, destPmo: 0, destPc: 0, puCc: 0, destCc: 0, puWt: 0, destWt: 0, destZelle: 0, destBc: 0, total: 0 },
            rental: { count: 0, days: 0, cash: 0, other: 0, total: 0 },
            warehouse: { count: 0, cash: 0, other: 0, total: 0 }
        };

        // Official table split: one row for regular jobs, one for deliveries, one for the total
        const zeroOfficial = () => ({ foreman: 0, helpers: 0, drivers: 0, cashDiesel: 0, hotel: 0, cashPu: 0, cashDest: 0, pmoPu: 0, puZelle: 0, puPc: 0, puBc: 0, puOther: 0, destOther: 0, pmoDeliveries: 0, destPmo: 0, destPc: 0, puCc: 0, destCc: 0, puWt: 0, destWt: 0, destZelle: 0, destBc: 0, total: 0 });
        s.officialJobs = zeroOfficial();
        s.officialDeliveries = zeroOfficial();
        const addOff = (delivery, key, value) => {
            s.official[key] += value;
            (delivery ? s.officialDeliveries : s.officialJobs)[key] += value;
        };

        data.jobs.forEach((j) => {
            const total = jobTotalOf(j);
            const delivery = isDeliveryJob(j);
            const dieselText = j.diesel || j.diesel_expense || '';
            const hotelText = j.hotel || j.hotel_expense || '';

            s.revenue += total;
            addOff(delivery, 'total', total);
            addOff(delivery, 'foreman', total > 0 ? total * 0.1 : 0);
            addOff(delivery, 'helpers', laborCost(j.helpers || j.helpers_cost));
            addOff(delivery, 'drivers', laborCost(j.drivers || j.drivers_cost));

            s.diesel += sumPlusSeparated(dieselText);
            s.hotel += sumPlusSeparated(hotelText);
            addOff(delivery, 'hotel', sumPlusSeparated(hotelText));
            String(dieselText).split('+').forEach((part) => {
                if (detectMethod(part) === 'Cash') addOff(delivery, 'cashDiesel', firstNumber(part));
            });

            if (delivery) {
                s.deliveries++;
            } else {
                // A job number belongs to G / C / P / T only when it is ONE letter followed by digits (G101, C205).
                // CANCEL 12, none, or an empty number are still counted, but under Other.
                const match = jobNoOf(j).toUpperCase().match(/^([A-Z])\d+/);
                const first = match ? match[1] : '';
                const bucket = ['G', 'C', 'P', 'T'].indexOf(first) !== -1 ? s.breakdown[first] : s.breakdown.Other;
                bucket.n++;
                bucket.rev += total;
                if (bucket === s.breakdown.Other) {
                    const kind = otherKindOf(jobNoOf(j));
                    bucket.kinds[kind] = (bucket.kinds[kind] || 0) + 1;
                }
            }

            const puEntries = parsePaymentEntries(j.pu || j.pu_payments);
            const destEntries = parsePaymentEntries(j.dest || j.destination || j.destination_payments);
            if (delivery) {
                puEntries.concat(destEntries).forEach((e) => { s.deliveryCollections += e.amount; });
            }

            puEntries.forEach((e) => {
                s.payments[e.method] += e.amount;
                if (e.method === 'Cash') addOff(delivery, 'cashPu', e.amount);
                else if (e.method === 'PMO') {
                    addOff(delivery, 'pmoPu', e.amount);
                    if (delivery) addOff(delivery, 'pmoDeliveries', e.amount);
                } else {
                    addOff(delivery, 'puOther', e.amount);
                    if (e.method === 'Zelle') addOff(delivery, 'puZelle', e.amount);
                    if (e.method === 'PC') addOff(delivery, 'puPc', e.amount);
                    if (e.method === 'BC') addOff(delivery, 'puBc', e.amount);
                    if (e.method === 'CC') addOff(delivery, 'puCc', e.amount);
                    if (e.method === 'WT') addOff(delivery, 'puWt', e.amount);
                }
            });

            destEntries.forEach((e) => {
                s.payments[e.method] += e.amount;
                if (e.method === 'Cash') addOff(delivery, 'cashDest', e.amount);
                else if (e.method === 'PMO') {
                    addOff(delivery, 'destPmo', e.amount);
                    if (delivery) addOff(delivery, 'pmoDeliveries', e.amount);
                } else {
                    addOff(delivery, 'destOther', e.amount);
                    if (e.method === 'Zelle') addOff(delivery, 'destZelle', e.amount);
                    if (e.method === 'PC') addOff(delivery, 'destPc', e.amount);
                    if (e.method === 'CC') addOff(delivery, 'destCc', e.amount);
                    if (e.method === 'WT') addOff(delivery, 'destWt', e.amount);
                    if (e.method === 'BC') addOff(delivery, 'destBc', e.amount);
                }
            });
        });

        data.rentals.forEach((r) => {
            const amount = parseMoney(r.amount);
            s.rental.count++;
            s.rental.days += rentalDays(r);
            s.rental.total += amount;
            if (/cash(?!app)/.test(rentalPayType(r).toLowerCase())) s.rental.cash += amount;
            else s.rental.other += amount;
        });

        data.warehouse.forEach((w) => {
            const amount = parseMoney(w.amount);
            s.warehouse.count++;
            s.warehouse.total += amount;
            if (/cash(?!app)/.test(warehousePayType(w).toLowerCase())) s.warehouse.cash += amount;
            else s.warehouse.other += amount;
        });

        s.nonDeliveryJobs = Math.max(0, s.jobs - s.deliveries);
        s.categorizedJobs = Object.keys(s.breakdown).reduce((n, k) => n + s.breakdown[k].n, 0);
        s.categorizedRevenue = Object.keys(s.breakdown).reduce((n, k) => n + s.breakdown[k].rev, 0);
        // Total Expenses = Diesel + Hotel + Warehouse + Truck Rentals
        s.expenses = s.diesel + s.hotel + s.warehouse.total + s.rental.total;
        // Reconciliation: Total Revenue + Delivery Collections + entry differences = Payment Methods Total
        s.paymentsTotal = Object.keys(s.payments).reduce((n, k) => n + s.payments[k], 0);
        s.paymentGap = s.paymentsTotal - s.revenue - s.deliveryCollections;
        return s;
    }

    // ==========================================
    // 6. SUMMARY TABLES (screen)
    // ==========================================
    function breakdownHTML(s) {
        const b = s.breakdown;
        const allTotal = s.categorizedRevenue + s.deliveryCollections;
        const note = (t) => `<div class="text-[9px] font-medium normal-case tracking-normal opacity-70">${t}</div>`;
        return `
        <div class="glass-panel p-5 rounded-2xl bg-white shadow-xs space-y-3 mb-4 w-full">
            <div>
                <h3 class="font-bold text-surface-900 text-sm uppercase tracking-wide">Jobs Breakdown by Prefix (G, C, P, T & Others) + Deliveries</h3>
                <p class="text-[11px] text-surface-500"><b>Other</b> = jobs whose number does not start with G, C, P or T${b.Other.n ? ' (' + otherKindsText(b.Other.kinds) + ')' : ''}. Deliveries are shown in their own column and are <b>not</b> part of Other.</p>
            </div>
            <div class="overflow-x-auto">
                <table class="w-full text-center border-collapse text-xs min-w-[900px]">
                    <thead>
                        <tr class="bg-surface-50 text-surface-700 uppercase text-[10px] tracking-wider border-b border-surface-200">
                            <th class="p-2.5 border-r">Category</th>
                            <th class="p-2.5 border-r text-primary-700 font-bold">G (${b.G.n})</th>
                            <th class="p-2.5 border-r text-info-700 font-bold">C (${b.C.n})</th>
                            <th class="p-2.5 border-r text-warning-700 font-bold">P (${b.P.n})</th>
                            <th class="p-2.5 border-r text-accent-700 font-bold">T (${b.T.n})</th>
                            <th class="p-2.5 border-r text-surface-600 font-bold cursor-help w-[150px]" title="Other (${b.Other.n}): ${otherKindsText(b.Other.kinds) || 'none'}">Other (${b.Other.n}) <i class="fa-solid fa-circle-info text-[9px] opacity-60"></i>${note('No G/C/P/T prefix: Numeric-only, Storage/Warehouse, Continue, Cancel, Named &amp; Blank')}</th>
                            <th class="p-2.5 border-r bg-primary-100 text-primary-800 font-extrabold">Jobs Total (${s.categorizedJobs})${note('G + C + P + T + Other')}</th>
                            <th class="p-2.5 border-r border-l-4 border-l-info-300 bg-info-50 text-info-800 font-extrabold">Deliveries (${s.deliveries})${note('Separate - no Foreman 10%')}</th>
                            <th class="p-2.5 bg-primary-600 text-white font-extrabold">Grand Total (${s.categorizedJobs + s.deliveries})${note('Jobs + Deliveries')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr class="font-bold text-xs">
                            <td class="p-3 border-r bg-surface-50 text-surface-800">Amount
                                <div class="text-[9px] font-medium text-surface-400 normal-case">Jobs: Total column &middot; Deliveries: PU + Dest collected</div></td>
                            <td class="p-3 border-r text-primary-600">${money(b.G.rev)}</td>
                            <td class="p-3 border-r text-info-600">${money(b.C.rev)}</td>
                            <td class="p-3 border-r text-warning-600">${money(b.P.rev)}</td>
                            <td class="p-3 border-r text-accent-600">${money(b.T.rev)}</td>
                            <td class="p-3 border-r text-surface-600">${money(b.Other.rev)}</td>
                            <td class="p-3 border-r bg-primary-50 text-primary-800 font-extrabold">${money(s.categorizedRevenue)}${note('Foreman 10% base')}</td>
                            <td class="p-3 border-r border-l-4 border-l-info-300 bg-info-50/50 text-info-700 font-extrabold">${money(s.deliveryCollections)}${note('Collections (PU + Dest)')}</td>
                            <td class="p-3 bg-primary-50 text-primary-800 font-extrabold text-sm">${money(allTotal)}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>`;
    }

    function paymentHTML(s) {
        const p = s.payments;
        const grand = Object.keys(p).reduce((n, k) => n + p[k], 0);
        return `
        <div class="glass-panel p-5 rounded-2xl bg-white shadow-xs space-y-3 mb-4">
            <div>
                <h3 class="font-bold text-surface-900 text-base">Payment Methods Summary Breakdown</h3>
                <p class="text-xs text-surface-500">Detailed distribution of revenue from PU Payments and Destination Payments</p>
            </div>
            <div class="overflow-x-auto">
                <table class="w-full text-center border-collapse text-xs min-w-[1000px]">
                    <thead>
                        <tr class="bg-surface-50 text-surface-700 uppercase text-[10px] tracking-wider border-b border-surface-200">
                            <th class="p-2 border-r">Cash</th>
                            <th class="p-2 border-r">Zelle</th>
                            <th class="p-2 border-r">CashApp</th>
                            <th class="p-2 border-r">PMO</th>
                            <th class="p-2 border-r">BC</th>
                            <th class="p-2 border-r">PC</th>
                            <th class="p-2 border-r">CC</th>
                            <th class="p-2 border-r">WT</th>
                            <th class="p-2 border-r">Unspecified</th>
                            <th class="p-2 bg-primary-600 text-white font-bold">Total Amount</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr class="font-bold text-xs">
                            <td class="p-3 border-r text-primary-600">${money(p.Cash)}</td>
                            <td class="p-3 border-r text-info-600">${money(p.Zelle)}</td>
                            <td class="p-3 border-r text-secondary-600">${money(p.CashApp)}</td>
                            <td class="p-3 border-r text-accent-600">${money(p.PMO)}</td>
                            <td class="p-3 border-r text-extra1-600">${money(p.BC)}</td>
                            <td class="p-3 border-r text-extra2-600">${money(p.PC)}</td>
                            <td class="p-3 border-r text-extra3-600">${money(p.CC)}</td>
                            <td class="p-3 border-r text-highlight-600">${money(p.WT)}</td>
                            <td class="p-3 border-r text-surface-600">${money(p.Unspecified)}</td>
                            <td class="p-3 bg-primary-50 text-primary-800 font-extrabold text-sm">${money(grand)}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
            ${reconciliationHTML(s)}
        </div>`;
    }

    // The CashApp option was added on this date; amounts before it were entered under Zelle

    // One line that explains how Total Revenue (PU + Dest) relates to the Job Totals (Total column)
    function reconciliationHTML(s) {
        const gap = Math.round(s.paymentGap);
        const gapPart = gap === 0 ? '' : `
                <span class="text-surface-400">${gap < 0 ? '&minus;' : '+'}</span>
                <span title="Jobs whose Total does not match their PU + Destination payments">Entry differences <b class="${gap < 0 ? 'text-alert-700' : 'text-warning-700'}">${money(Math.abs(gap))}</b></span>`;
        return `
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-surface-600 bg-surface-50 rounded-xl px-4 py-2.5">
                <span title="Sum of the Total column of regular jobs (Foreman 10% base)">Job Totals <b class="text-surface-800">${money(s.revenue)}</b></span>
                <span class="text-surface-400">+</span>
                <span title="Dest Balance received on delivery jobs (no Total, so no Foreman 10%)">Delivery Collections <b class="text-info-700">${money(s.deliveryCollections)}</b></span>
                ${gapPart}
                <span class="text-surface-400">=</span>
                <span>Total Revenue (PU + Dest) <b class="text-primary-800">${money(s.paymentsTotal)}</b></span>
            </div>`;
    }

    // Rows of the Official table: Jobs, Deliveries, Total.
    // Deliveries have no Total column (no Foreman 10%), so their "Total After Deposit" is what was collected (PU + Dest).
    function officialRows(s) {
        const jobsAfter = s.officialJobs.total;
        const delAfter = s.deliveryCollections;
        return [
            { label: 'Jobs', note: s.nonDeliveryJobs + ' jobs', o: s.officialJobs, after: jobsAfter, afterNote: 'Sum of Total column' },
            { label: 'Deliveries', note: s.deliveries + ' deliveries', o: s.officialDeliveries, after: delAfter, afterNote: 'Collections (PU + Dest)' },
            { label: 'Total', note: 'Jobs + Deliveries', o: s.official, after: jobsAfter + delAfter, afterNote: 'Jobs + Deliveries', isTotal: true }
        ];
    }

    function officialHTML(s) {
        return `
        <div class="space-y-6">
            <div class="bg-white rounded-2xl shadow-sm border border-surface-200/80 p-6 space-y-4 mt-6 print:p-2">
                <div class="border-b border-surface-100 pb-3 flex flex-wrap justify-between items-center gap-2">
                    <div>
                        <h3 class="text-sm font-bold text-surface-800">Official Period Financial Summary</h3>
                        <p class="text-[11px] text-surface-400">Labor fees, cash, Zelle, and PMO summary</p>
                    </div>
                </div>
                <p class="md:hidden text-[10px] text-surface-400 -mb-2"><i class="fa-solid fa-arrows-left-right mr-1"></i>Swipe sideways to see all columns. Type and Total stay in view.</p>
                <div class="overflow-x-auto rounded-xl border border-surface-100" style="-webkit-overflow-scrolling:touch">
                    <table class="w-full text-left border-collapse text-[11px] min-w-[1500px] [&_th]:whitespace-nowrap [&_td]:whitespace-nowrap">
                        <thead>
                            <tr class="bg-surface-50 text-surface-500 uppercase font-bold text-[9px] border-b border-surface-200/80">
                                <th class="p-1.5 border-r text-center text-[9px] tracking-wider" colspan="6"></th>
                                <th class="p-1.5 border-r text-center text-[9px] tracking-wider text-primary-700" colspan="2">Cash</th>
                                <th class="p-1.5 border-r text-center text-[9px] tracking-wider text-info-700" colspan="2">PMO</th>
                                <th class="p-1.5 border-r text-center text-[9px] tracking-wider text-accent-700" colspan="2">Zelle</th>
                                <th class="p-1.5 border-r text-center text-[9px] tracking-wider text-accent-700" colspan="2">PC</th>
                                <th class="p-1.5 border-r text-center text-[9px] tracking-wider text-accent-700" colspan="2">BC</th>
                                <th class="p-1.5 border-r text-center text-[9px] tracking-wider text-accent-700" colspan="2">CC</th>
                                <th class="p-1.5 border-r text-center text-[9px] tracking-wider text-accent-700" colspan="2">WT</th>
                                <th class="p-1.5 border-r text-center text-[9px] tracking-wider"></th>
                            </tr>
                            <tr class="bg-surface-50 text-surface-600 uppercase font-bold border-b border-surface-200/80 text-[10px]">
                                <th class="p-2.5 border-r text-left sticky left-0 z-20 bg-surface-50">Type</th>
                                <th class="p-2.5 border-r text-center">Foreman</th>
                                <th class="p-2.5 border-r text-center">Helpers</th>
                                <th class="p-2.5 border-r text-center">Drivers</th>
                                <th class="p-2.5 border-r text-center text-warning-700 bg-warning-50/50">Cash Diesel</th>
                                <th class="p-2.5 border-r text-center">Total Hotels</th>
                                <th class="p-2.5 border-r text-center text-primary-700 bg-primary-50/30">Cash PU</th>
                                <th class="p-2.5 border-r text-center text-primary-700 bg-primary-50/30">Cash Balance</th>
                                <th class="p-2.5 border-r text-center text-info-700 bg-info-50/30">PMO PU</th>
                                <th class="p-2.5 border-r text-center text-info-700 bg-info-50/30">PMO Balance</th>
                                <th class="p-2.5 border-r text-center text-accent-700 bg-accent-50/30">Zelle PU</th>
                                <th class="p-2.5 border-r text-center text-accent-700 bg-accent-50/30">Zelle Balance</th>
                                <th class="p-2.5 border-r text-center text-accent-700 bg-accent-50/30">PC PU</th>
                                <th class="p-2.5 border-r text-center text-accent-700 bg-accent-50/30">PC Balance</th>
                                <th class="p-2.5 border-r text-center text-accent-700 bg-accent-50/30">BC PU</th>
                                <th class="p-2.5 border-r text-center text-accent-700 bg-accent-50/30">BC Balance</th>
                                <th class="p-2.5 border-r text-center text-accent-700 bg-accent-50/30">CC PU</th>
                                <th class="p-2.5 border-r text-center text-accent-700 bg-accent-50/30">CC Balance</th>
                                <th class="p-2.5 border-r text-center text-accent-700 bg-accent-50/30">WT PU</th>
                                <th class="p-2.5 border-r text-center text-accent-700 bg-accent-50/30">WT Balance</th>
                                <th class="p-2.5 text-center bg-primary-600 text-white font-extrabold sticky right-0 z-20 shadow-[-6px_0_8px_-6px_rgba(0,0,0,.25)]">Total After Deposit</th>
                            </tr>
                        </thead>
                        <tbody class="font-semibold text-surface-700 divide-y divide-surface-100">
                            ${officialRows(s).map((r) => `
                            <tr class="${r.isTotal ? 'bg-surface-50 font-extrabold text-surface-900 border-t-2 border-surface-300' : 'hover:bg-surface-50 transition-colors'}">
                                <td class="p-2.5 border-r text-left whitespace-nowrap sticky left-0 z-10 ${r.isTotal ? 'bg-surface-50' : 'bg-white'} shadow-[6px_0_8px_-6px_rgba(0,0,0,.15)]">${r.label}<div class="text-[9px] font-medium text-surface-400">${r.note}</div></td>
                                <td class="p-2.5 border-r text-center">${money(r.o.foreman)}</td>
                                <td class="p-2.5 border-r text-center">${money(r.o.helpers)}</td>
                                <td class="p-2.5 border-r text-center">${money(r.o.drivers)}</td>
                                <td class="p-2.5 border-r text-center text-warning-700 font-bold bg-warning-50/20">${money(r.o.cashDiesel)}</td>
                                <td class="p-2.5 border-r text-center">${money(r.o.hotel)}</td>
                                <td class="p-2.5 border-r text-center text-primary-600 font-bold">${money(r.o.cashPu)}</td>
                                <td class="p-2.5 border-r text-center text-primary-600 font-bold">${money(r.o.cashDest)}</td>
                                <td class="p-2.5 border-r text-center text-info-600 font-bold">${money(r.o.pmoPu)}</td>
                                <td class="p-2.5 border-r text-center text-info-600 font-bold">${money(r.o.destPmo)}</td>
                                <td class="p-2.5 border-r text-center text-accent-600 font-bold">${money(r.o.puZelle)}</td>
                                <td class="p-2.5 border-r text-center text-accent-600 font-bold">${money(r.o.destZelle)}</td>
                                <td class="p-2.5 border-r text-center text-accent-600 font-bold">${money(r.o.puPc)}</td>
                                <td class="p-2.5 border-r text-center text-accent-600 font-bold">${money(r.o.destPc)}</td>
                                <td class="p-2.5 border-r text-center text-accent-600 font-bold">${money(r.o.puBc)}</td>
                                <td class="p-2.5 border-r text-center text-accent-600 font-bold">${money(r.o.destBc)}</td>
                                <td class="p-2.5 border-r text-center text-accent-600 font-bold">${money(r.o.puCc)}</td>
                                <td class="p-2.5 border-r text-center text-accent-600 font-bold">${money(r.o.destCc)}</td>
                                <td class="p-2.5 border-r text-center text-accent-600 font-bold">${money(r.o.puWt)}</td>
                                <td class="p-2.5 border-r text-center text-accent-600 font-bold">${money(r.o.destWt)}</td>
                                <td class="p-2.5 text-center bg-primary-50 text-primary-800 font-extrabold text-xs sticky right-0 z-10 shadow-[-6px_0_8px_-6px_rgba(0,0,0,.25)]">${money(r.after)}<div class="text-[9px] font-medium text-surface-400">${r.afterNote}</div></td>
                            </tr>`).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>`;
    }

    function smallSummaryHTML(opts) {
        return `
        <div class="bg-white rounded-2xl shadow-sm border border-surface-200/80 p-6 space-y-4 mt-6 print:p-2">
            <div class="border-b border-surface-100 pb-3 flex flex-wrap justify-between items-center gap-2">
                <div>
                    <h3 class="text-sm font-bold text-surface-800">${opts.title}</h3>
                    <p class="text-[11px] text-surface-400">${opts.subtitle}</p>
                </div>
                <div class="flex items-center gap-2">
                    <span class="text-xs font-bold text-surface-700 bg-surface-100 px-3 py-1 rounded-xl">
                        Total Records: <span class="${opts.countClass}">${opts.count}</span>
                    </span>
                </div>
            </div>
            <div class="overflow-x-auto rounded-xl border border-surface-100">
                <table class="w-full text-left border-collapse text-[11px]">
                    <thead>
                        <tr class="bg-surface-50 text-surface-600 uppercase font-bold border-b border-surface-200/80 text-[10px]">
                            <th class="p-2.5 border-r text-center">${opts.firstHead}</th>
                            <th class="p-2.5 border-r text-center text-primary-700 bg-primary-50/30">Cash Payments</th>
                            <th class="p-2.5 border-r text-center text-info-700 bg-info-50/30">Other Payments</th>
                            <th class="p-2.5 text-center ${opts.totalHeadClass} text-white font-extrabold">Grand Total Cost</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr class="font-semibold text-surface-700 ${opts.rowClass}">
                            <td class="p-2.5 border-r text-center font-bold">${opts.firstValue}</td>
                            <td class="p-2.5 border-r text-center text-primary-600 font-bold">${money(opts.cash)}</td>
                            <td class="p-2.5 border-r text-center text-info-600 font-bold">${money(opts.other)}</td>
                            <td class="p-2.5 text-center ${opts.totalValueClass} font-extrabold">${money(opts.total)}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>`;
    }

    function rentalSummaryHTML(s) {
        return smallSummaryHTML({
            title: 'Private Truck Rental Financial Summary',
            subtitle: 'Summary of rental duration, cash payments, and total costs',
            count: s.rental.count, countClass: 'text-primary-600',
            firstHead: 'Total Days', firstValue: s.rental.days + ' Days',
            cash: s.rental.cash, other: s.rental.other, total: s.rental.total,
            totalHeadClass: 'bg-warning-600', rowClass: 'bg-warning-50/20', totalValueClass: 'text-warning-900'
        });
    }

    function warehouseSummaryHTML(s) {
        return smallSummaryHTML({
            title: 'Warehouse & Others Financial Summary',
            subtitle: 'Summary of warehouse expenses and operational costs',
            count: s.warehouse.count, countClass: 'text-accent-600',
            firstHead: 'Total Items', firstValue: s.warehouse.count + ' Items',
            cash: s.warehouse.cash, other: s.warehouse.other, total: s.warehouse.total,
            totalHeadClass: 'bg-accent-700', rowClass: 'bg-accent-50/20', totalValueClass: 'text-accent-900'
        });
    }

    // ==========================================
    // 7. DETAILED TABLES (shared by the Detailed page and the PDF)
    // ==========================================
    const JOB_COLS = [
        { h: 'Date' }, { h: 'Job No', b: 1 }, { h: 'Lot' }, { h: 'From State' }, { h: 'To State' }, { h: 'Foreman Name' },
        { h: 'Foreman 10%', b: 1, tone: 'emerald' }, { h: 'Helpers' }, { h: 'Drivers' },
        { h: 'Diesel', b: 1, tone: 'amber' }, { h: 'Hotel', b: 1, tone: 'blue' },
        { h: 'Total After Deposit', b: 1, tone: 'emerald' }, { h: 'P.U Payment' }, { h: 'Dest Balance' }
    ];
    const RENTAL_COLS = [
        { h: 'Date' }, { h: 'Truck / Label', b: 1 }, { h: 'Days' }, { h: 'Paid By' },
        { h: 'Payment Type' }, { h: 'Amount', b: 1, tone: 'amber' }
    ];
    const WAREHOUSE_COLS = [
        { h: 'Date' }, { h: 'Category / Type', b: 1 }, { h: 'Description / Facility' },
        { h: 'Payment Method' }, { h: 'Amount', b: 1, tone: 'purple' }
    ];

    const displayDate = (value) => toDateKey(value) || String(value || '-');

    function jobCells(j) {
        const total = jobTotalOf(j);
        const route = routeParts(j);
        const helpers = j.helpers || j.helpers_cost;
        const drivers = j.drivers || j.drivers_cost;
        return [
            displayDate(jobDateOf(j)),
            jobNoOf(j) || '-',
            j.lot_no ? String(j.lot_no) + (j.tape_color ? ' (' + String(j.tape_color) + ')' : '') : '-',
            route[0],
            route[1],
            j.foreman || j.foremanName || j.foreman_name || '-',
            total > 0 ? money(total * 0.1) : '-',
            typeof window.parseHelpersDisplay === 'function' ? window.parseHelpersDisplay(helpers) : (helpers || '-'),
            typeof window.parseDriversDisplay === 'function' ? window.parseDriversDisplay(drivers) : (drivers || '-'),
            j.diesel || j.diesel_expense || '-',
            j.hotel || j.hotel_expense || '-',
            money(total),
            j.pu || j.pu_payments || '-',
            j.dest || j.destination || j.destination_payments || '-'
        ];
    }

    function routeParts(j) {
        const r = String(j.route || '');
        const arrow = r.indexOf('\u2192') !== -1 ? '\u2192' : (r.indexOf('->') !== -1 ? '->' : '');
        if (arrow) {
            const p = r.split(arrow);
            return [p[0].trim() || '-', (p[1] || '').trim() || '-'];
        }
        if (r.trim()) return [r.trim(), '-'];
        return [j.route_from || '-', j.route_to || '-'];
    }

    function rentalCells(r) {
        return [displayDate(r.date), rentalLabel(r), rentalDays(r) + ' Days', rentalPaidBy(r), rentalPayType(r) || '-', money(r.amount)];
    }

    function warehouseCells(w) {
        return [displayDate(w.date), w.services || w.category || '-', w.details || w.description || '-', warehousePayType(w) || '-', money(w.amount)];
    }

    function detailSections(data, s) {
        return [
            {
                key: 'jobs', title: '1. Dispatch Operations Detailed Records', subtitle: 'Detailed job operations, crew allocations, and revenues',
                badge: data.jobs.length + ' Jobs', tone: 'emerald', cols: JOB_COLS, rows: data.jobs.map(jobCells),
                footLabel: 'Total (' + data.jobs.length + ' records)', footSpan: 11, footValue: money(s.revenue), footTail: 2
            },
            {
                key: 'rentals', title: '2. Private Truck Rental Detailed Records', subtitle: 'External truck rentals inside the selected period',
                badge: data.rentals.length + ' Records', tone: 'amber', cols: RENTAL_COLS, rows: data.rentals.map(rentalCells),
                footLabel: 'Total (' + data.rentals.length + ' records)', footSpan: 5, footValue: money(s.rental.total), footTail: 0
            },
            {
                key: 'warehouse', title: '3. Warehouse & Expenses Detailed Records', subtitle: 'Facility costs, storage units and miscellaneous expenses',
                badge: data.warehouse.length + ' Records', tone: 'purple', cols: WAREHOUSE_COLS, rows: data.warehouse.map(warehouseCells),
                footLabel: 'Total (' + data.warehouse.length + ' records)', footSpan: 4, footValue: money(s.warehouse.total), footTail: 0
            }
        ];
    }

    const TONE_TEXT = { emerald: 'text-primary-700', amber: 'text-warning-700', blue: 'text-info-700', purple: 'text-accent-700' };
    const BADGE_CLASS = {
        emerald: 'text-primary-700 bg-primary-50 border-primary-200',
        amber: 'text-warning-700 bg-warning-50 border-warning-200',
        purple: 'text-accent-700 bg-accent-50 border-accent-200'
    };

    function screenSection(sec) {
        const head = sec.cols.map((c) => `<th class="p-3 border text-center${c.tone ? ' ' + TONE_TEXT[c.tone] : ''}">${esc(c.h)}</th>`).join('');
        const body = sec.rows.length
            ? sec.rows.map((cells) => `<tr class="hover:bg-surface-50 transition-colors text-surface-700 text-xs">${cells.map((v, i) => {
                const c = sec.cols[i];
                return `<td class="p-2.5 border-r text-center${c.b ? ' font-bold' : ''}${c.tone ? ' ' + TONE_TEXT[c.tone] : ''}">${esc(v)}</td>`;
            }).join('')}</tr>`).join('')
            : `<tr><td colspan="${sec.cols.length}" class="p-5 text-center text-surface-400">No records found in this period</td></tr>`;
        const foot = sec.rows.length
            ? `<tfoot><tr class="bg-primary-50 text-primary-800 font-extrabold text-xs">
                    <td colspan="${sec.footSpan}" class="p-2.5 text-right">${esc(sec.footLabel)}</td>
                    <td class="p-2.5 text-center">${esc(sec.footValue)}</td>
                    ${sec.footTail ? `<td colspan="${sec.footTail}"></td>` : ''}
               </tr></tfoot>`
            : '';
        return `
        <div class="glass-panel rounded-2xl overflow-hidden bg-white shadow-xs p-5 border border-surface-200 space-y-3 w-full">
            <div class="flex justify-between items-center border-b border-surface-100 pb-3">
                <div>
                    <h4 class="font-bold text-surface-800 text-sm">${esc(sec.title)}</h4>
                    <p class="text-[11px] text-surface-400">${esc(sec.subtitle)}</p>
                </div>
                <span class="text-xs font-bold ${BADGE_CLASS[sec.tone]} px-3 py-1 rounded-lg border">${esc(sec.badge)}</span>
            </div>
            <div class="overflow-x-auto w-full">
                <table class="w-full text-left text-xs border-collapse${sec.key === 'jobs' ? ' min-w-[1100px]' : ' min-w-[640px]'}">
                    <thead class="bg-surface-50 text-surface-600 uppercase text-[10px] font-bold border-b border-surface-200"><tr>${head}</tr></thead>
                    <tbody class="divide-y divide-surface-100" data-compact="${sec.key}">${body}</tbody>
                    ${foot}
                </table>
            </div>
        </div>`;
    }

    // ==========================================
    // 8. SCREEN RENDERING
    // ==========================================
    function setText(id, value) {
        const el = $(id);
        if (el) el.innerText = value;
    }

    function setHTML(id, html) {
        const el = $(id);
        if (el) el.innerHTML = html;
    }

    function renderCards(s) {
        setText('sumTotalJobs', s.nonDeliveryJobs);
        setText('sumTotalDeliveries', s.deliveries);
        setText('sumDeliveryCollections', 'Collections ' + money(s.deliveryCollections));
        setText('sumTotalRevenue', money(s.paymentsTotal));
        setText('sumRevenueSplit', s.nonDeliveryJobs + ' Jobs (' + money(s.paymentsTotal - s.deliveryCollections) + ') + ' +
            s.deliveries + ' Deliveries (' + money(s.deliveryCollections) + ')');
        setText('sumTotalExpenses', money(s.expenses));
    }

    function renderSummary(s) {
        setHTML('monthlyRevenueContainer', breakdownHTML(s));
        setHTML('paymentSummaryContainer', paymentHTML(s));
        setHTML('summaryReportContainer', officialHTML(s));
        const truckId = $('truckRentalPDFSummarySection') ? 'truckRentalPDFSummarySection' : 'truckRentalSummaryContainer';
        setHTML(truckId, rentalSummaryHTML(s));
        setHTML('warehousePDFSummarySection', warehouseSummaryHTML(s));
    }

    function renderDetailed(data, s) {
        const host = $('detailedReportContainer') || $('detailedReportView');
        if (!host) return;
        host.innerHTML = `
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-surface-500">
                <span><i class="fa-regular fa-calendar mr-1.5 text-primary-600"></i>Period: <span class="text-surface-800">${esc(periodText(data.start, data.end))}</span></span>
                <span class="text-surface-400">${data.jobs.length} jobs &middot; ${data.rentals.length} rentals &middot; ${data.warehouse.length} warehouse records</span>
            </div>
            ${detailSections(data, s).map(screenSection).join('')}`;
    }

    function activeMode() {
        const detailed = $('detailedReportView');
        return detailed && !detailed.classList.contains('hidden') ? 'detailed' : 'summary';
    }

    function renderActive(mode) {
        const data = getReportData();
        const s = computeSummary(data);
        renderCards(s);
        if (mode === 'detailed') renderDetailed(data, s);
        else renderSummary(s);
    }

    function switchReportMode(mode) {
        const summaryView = $('summaryReportView');
        const detailedView = $('detailedReportView');
        const btnSummary = $('btnSummaryMode');
        const btnDetailed = $('btnDetailedMode');
        if (!summaryView || !detailedView) return;

        const on = 'px-4 py-2 text-xs font-semibold rounded-lg bg-primary-600 text-white transition cursor-pointer';
        const off = 'px-4 py-2 text-xs font-semibold rounded-lg bg-surface-100 text-surface-600 hover:bg-surface-200 transition cursor-pointer';

        if (mode === 'detailed') {
            summaryView.classList.add('hidden');
            detailedView.classList.remove('hidden');
            if (btnDetailed) btnDetailed.className = on;
            if (btnSummary) btnSummary.className = off;
        } else {
            mode = 'summary';
            summaryView.classList.remove('hidden');
            detailedView.classList.add('hidden');
            if (btnSummary) btnSummary.className = on;
            if (btnDetailed) btnDetailed.className = off;
        }
        renderActive(mode);
    }

    function applyReportFilters() {
        renderActive(activeMode());
    }

    function resetReportFilters() {
        const startEl = $('reportStartDate');
        const endEl = $('reportEndDate');
        if (startEl) startEl.value = '';
        if (endEl) endEl.value = '';
        renderActive(activeMode());
    }

    // Fresh truck rental / warehouse data each time the Reports tab opens
    async function refreshSources() {
        try {
            if (typeof window.loadPrivateTruckRentals === 'function') await window.loadPrivateTruckRentals();
            else if (typeof window.loadTruckRentals === 'function') await window.loadTruckRentals();
        } catch (e) { console.error('Reports: truck rentals not refreshed', e); }
        try {
            if (typeof window.loadWarehouseData === 'function') await window.loadWarehouseData();
            else if (typeof window.loadWarehouseRecords === 'function') await window.loadWarehouseRecords();
        } catch (e) { console.error('Reports: warehouse records not refreshed', e); }
    }

    async function renderReportsTab() {
        switchReportMode('summary');
        await refreshSources();
        renderActive(activeMode());
    }

    // ==========================================
    // 9. PDF (Summary first, then Detailed - same period)
    // ==========================================
    // All PDF colors come from theme.js
    // PDF is printed on white paper, so it keeps its own fixed formal colours
    // (navy ink + one steel-blue accent) and does not follow the app theme.
    const PDF_INK = { 50: '#F4F6FA', 100: '#E6EBF4', 200: '#D5DCE9', 300: '#C3CCDD', 400: '#8E9BB4', 500: '#5F6E8A', 600: '#46546F', 700: '#2A3650', 800: '#1B2538', 900: '#1B2538' };
    const T = (role, shade) => (role === 'surface' ? (PDF_INK[shade] || PDF_INK[500]) : (role === 'primary' || role === 'info') ? '#2F5597' : '#1B2538');
    const TINT = window.PDF_TINTS;
    const PDF_CSS = `
        :root { --ink:#1B2538; --muted:#5F6E8A; --line:#D5DCE9; --accent:#2F5597; }
        @page { size: A4 landscape; margin: 0; }
        .sheet { padding: 9mm; box-sizing: border-box; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
        * { box-sizing: border-box; }
        html, body { margin: 0; padding: 0; }
        body { font-family: "Segoe UI", Inter, system-ui, -apple-system, Arial, sans-serif; color: var(--ink); font-size: 10px; line-height: 1.5; font-weight: 400; background: #fff;
               -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        b, strong { font-weight: 500; }
        .hero { background: none; color: var(--ink); padding: 0 0 12px; border-bottom: 1px solid var(--accent); display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; }
        .brand { font-size: 9px; letter-spacing: .24em; text-transform: uppercase; color: var(--accent); font-weight: 500; }
        .hero h1 { margin: 4px 0 0; font-size: 20px; font-weight: 300; letter-spacing: .01em; }
        .hero .period { text-align: right; color: var(--muted); }
        .hero .period .lbl { font-size: 8px; letter-spacing: .16em; text-transform: uppercase; }
        .hero .period .val { font-size: 12px; color: var(--ink); margin-top: 2px; }
        .hero .period .meta { font-size: 8.5px; margin-top: 2px; }
        .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0; margin: 16px 0 4px; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
        .kpi { border: 0; border-radius: 0; padding: 10px 14px; background: none; }
        .kpi + .kpi { border-left: 1px solid var(--line); }
        .kpi .l { font-size: 8px; letter-spacing: .12em; text-transform: uppercase; color: var(--muted); font-weight: 400; }
        .kpi .v { font-size: 19px; font-weight: 300; margin-top: 3px; letter-spacing: -.01em; }
        .sec { display: flex; align-items: center; gap: 10px; margin: 18px 0 8px; font-size: 11px; letter-spacing: .14em; text-transform: uppercase; font-weight: 500; color: var(--accent); }
        .sec::after { content: ""; flex: 1; border-top: 1px solid var(--line); }
        .sec small { font-size: 9px; color: var(--muted); font-weight: 400; letter-spacing: .04em; text-transform: none; }
        .card { border: 1px solid var(--line); border-radius: 6px; padding: 9px 11px 6px; margin-bottom: 10px; background: #fff; break-inside: avoid; page-break-inside: avoid; }
        .card h3 { margin: 0 0 6px; font-size: 10px; font-weight: 500; color: var(--ink); letter-spacing: .02em; }
        .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        table { width: 100%; border-collapse: collapse; font-size: 9px; }
        thead { display: table-header-group; }
        tfoot { display: table-row-group; }
        tr { break-inside: avoid; page-break-inside: avoid; }
        th { background: none; color: var(--muted); font-weight: 500; font-size: 7.6px; text-transform: uppercase; letter-spacing: .08em; padding: 6px 4px; border-bottom: 1px solid var(--ink); text-align: center; }
        td { padding: 5px 4px; border-bottom: 1px solid #E6EAF2; text-align: center; font-weight: 400; background: none; }
        tbody tr:nth-child(even) td { background: none; }
        td.b { font-weight: 500; }
        .t-emerald, .t-amber, .t-blue, .t-purple { color: var(--ink); }
        th.hl { background: none; color: var(--accent); border-bottom-color: var(--accent); }
        td.hl { background: none !important; color: var(--ink); font-weight: 500; }
        tfoot td { background: none; color: var(--ink); font-weight: 500; border-top: 1px solid var(--ink); border-bottom: none; padding: 6px 4px; }
        td.r { text-align: right; padding-right: 10px; }
        .empty { text-align: center; color: var(--muted); padding: 14px; font-size: 10px; }
        .pagebreak { break-before: page; page-break-before: always; }
        .foot { margin-top: 14px; padding-top: 6px; border-top: 1px solid var(--line); color: var(--muted); font-size: 8px; display: flex; justify-content: space-between; }
    `;

    function pdfTable(cols, rowsHtml) {
        return `<table><thead><tr>${cols}</tr></thead><tbody>${rowsHtml}</tbody></table>`;
    }

    function pdfDetailSection(sec) {
        const head = sec.cols.map((c) => `<th>${esc(c.h)}</th>`).join('');
        const rows = sec.rows.length
            ? sec.rows.map((cells) => `<tr>${cells.map((v, i) => {
                const c = sec.cols[i];
                const cls = [c.b ? 'b' : '', c.tone ? 't-' + c.tone : ''].filter(Boolean).join(' ');
                return `<td${cls ? ' class="' + cls + '"' : ''}>${esc(v)}</td>`;
            }).join('')}</tr>`).join('')
            : `<tr><td colspan="${sec.cols.length}" class="empty">No records found in this period</td></tr>`;
        const foot = sec.rows.length
            ? `<tfoot><tr><td colspan="${sec.footSpan}" class="r">${esc(sec.footLabel)}</td><td>${esc(sec.footValue)}</td>${sec.footTail ? `<td colspan="${sec.footTail}"></td>` : ''}</tr></tfoot>`
            : '';
        return `
            <div class="sec">${esc(sec.title)}<small>${esc(sec.badge)}</small></div>
            <table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody>${foot}</table>`;
    }

    function buildPdfHTML(data, s) {
        const b = s.breakdown, p = s.payments, o = s.official;
        const paymentTotal = Object.keys(p).reduce((n, k) => n + p[k], 0);
        const typeLabel = { all: '', delivery: 'Deliveries only', moving: 'Moving jobs only' }[data.type] || '';
        const generated = new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

        const breakdown = `
            <div class="card"><h3>Jobs Breakdown by Prefix + Deliveries</h3>
            ${pdfTable(
                `<th>Category</th><th class="t-emerald">G (${b.G.n})</th><th class="t-blue">C (${b.C.n})</th><th class="t-amber">P (${b.P.n})</th><th class="t-purple">T (${b.T.n})</th><th>Other (${b.Other.n})<div style="font-size:6px;font-weight:500">No G/C/P/T prefix</div></th><th>Jobs Total (${s.categorizedJobs})<div style="font-size:6px;font-weight:500">G + C + P + T + Other</div></th><th style="border-left:3px solid ${T('info', 300)};color:${T('info', 700)}">Deliveries (${s.deliveries})<div style="font-size:6px;font-weight:500">Separate - no Foreman 10%</div></th><th class="hl">Grand Total (${s.categorizedJobs + s.deliveries})<div style="font-size:6px;font-weight:500">Jobs + Deliveries</div></th>`,
                `<tr><td class="b">Amount<div style="font-size:6.5px;font-weight:500;color:${T('surface', 500)}">Jobs: Total column &middot; Deliveries: PU + Dest collected</div></td><td>${money(b.G.rev)}</td><td>${money(b.C.rev)}</td><td>${money(b.P.rev)}</td><td>${money(b.T.rev)}</td><td>${money(b.Other.rev)}</td><td class="b">${money(s.categorizedRevenue)}<div style="font-size:6px;font-weight:500;color:${T('surface', 500)}">Foreman 10% base</div></td><td class="b" style="border-left:3px solid ${T('info', 300)};color:${T('info', 700)}">${money(s.deliveryCollections)}<div style="font-size:6px;font-weight:500">Collections (PU + Dest)</div></td><td class="hl">${money(s.categorizedRevenue + s.deliveryCollections)}</td></tr>`
            )}
            <div style="margin-top:4px;font-size:7.5px;color:${T('surface', 500)}"><b>Other</b> = jobs whose number does not start with G, C, P or T${b.Other.n ? ': ' + otherKindsText(b.Other.kinds) : ''}. Deliveries are shown in their own column and are not part of Other.</div></div>`;

        const payments = `
            <div class="card"><h3>Payment Methods Summary (PU Payments + Destination Payments)</h3>
            ${pdfTable(
                ['Cash', 'Zelle', 'CashApp', 'PMO', 'BC', 'PC', 'CC', 'WT', 'Unspecified'].map((n) => `<th>${n}</th>`).join('') + '<th class="hl">Total Amount</th>',
                `<tr>${['Cash', 'Zelle', 'CashApp', 'PMO', 'BC', 'PC', 'CC', 'WT', 'Unspecified'].map((n) => `<td>${money(p[n])}</td>`).join('')}<td class="hl">${money(paymentTotal)}</td></tr>`
            )}
            <div style="margin-top:6px;font-size:8.5px;color:${T('surface', 600)}">
                Job Totals <b>${money(s.revenue)}</b> + Delivery Collections <b style="color:${T('info', 700)}">${money(s.deliveryCollections)}</b>${Math.round(s.paymentGap) === 0 ? '' : ` ${s.paymentGap < 0 ? '&minus;' : '+'} Entry differences <b>${money(Math.abs(Math.round(s.paymentGap)))}</b>`} = Total Revenue (PU + Dest) <b>${money(paymentTotal)}</b>
            </div></div>`;

        const official = `
            <div class="card"><h3>Official Period Financial Summary</h3>
            ${pdfTable(
                `<th>Type</th><th>Foreman 10%</th><th>Helpers</th><th>Drivers</th><th>Cash Diesel</th><th>Total Hotels</th><th>Cash PU</th><th>Cash Balance</th><th>PMO PU</th><th>PMO Balance</th><th>Zelle PU</th><th>Zelle Balance</th><th>PC PU</th><th>PC Balance</th><th>BC PU</th><th>BC Balance</th><th>CC PU</th><th>CC Balance</th><th>WT PU</th><th>WT Balance</th><th class="hl">Total After Deposit</th>`,
                officialRows(s).map((r) => `<tr${r.isTotal ? ' style="font-weight:500;border-top:2px solid ' + T('surface', 300) + '"' : ''}><td class="b">${r.label}<div style="font-size:6.5px;font-weight:500;color:${T('surface', 500)}">${r.note}</div></td><td>${money(r.o.foreman)}</td><td>${money(r.o.helpers)}</td><td>${money(r.o.drivers)}</td><td>${money(r.o.cashDiesel)}</td><td>${money(r.o.hotel)}</td><td>${money(r.o.cashPu)}</td><td>${money(r.o.cashDest)}</td><td>${money(r.o.pmoPu)}</td><td>${money(r.o.destPmo)}</td><td>${money(r.o.puZelle)}</td><td>${money(r.o.destZelle)}</td><td>${money(r.o.puPc)}</td><td>${money(r.o.destPc)}</td><td>${money(r.o.puBc)}</td><td>${money(r.o.destBc)}</td><td>${money(r.o.puCc)}</td><td>${money(r.o.destCc)}</td><td>${money(r.o.puWt)}</td><td>${money(r.o.destWt)}</td><td class="hl">${money(r.after)}<div style="font-size:6.5px;font-weight:500">${r.afterNote}</div></td></tr>`).join('')
            )}</div>`;

        const rental = `
            <div class="card"><h3>Private Truck Rental Summary (${s.rental.count} records)</h3>
            ${pdfTable(
                `<th>Total Days</th><th>Cash Payments</th><th>Other Payments</th><th class="hl">Grand Total</th>`,
                `<tr><td>${s.rental.days} Days</td><td>${money(s.rental.cash)}</td><td>${money(s.rental.other)}</td><td class="hl">${money(s.rental.total)}</td></tr>`
            )}</div>`;

        const warehouse = `
            <div class="card"><h3>Warehouse & Others Summary (${s.warehouse.count} records)</h3>
            ${pdfTable(
                `<th>Total Items</th><th>Cash Payments</th><th>Other Payments</th><th class="hl">Grand Total</th>`,
                `<tr><td>${s.warehouse.count} Items</td><td>${money(s.warehouse.cash)}</td><td>${money(s.warehouse.other)}</td><td class="hl">${money(s.warehouse.total)}</td></tr>`
            )}</div>`;

        return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Our System - Financial & Operations Report</title>
<style>${PDF_CSS}</style>
</head>
<body>
<div class="sheet">
    <div class="hero">
        <div>
            <div class="brand">Our System</div>
            <h1>Financial &amp; Operations Report</h1>
        </div>
        <div class="period">
            <div class="lbl">Report period</div>
            <div class="val">${esc(periodText(data.start, data.end))}</div>
            <div class="meta">${typeLabel ? esc(typeLabel) + ' &middot; ' : ''}Generated ${esc(generated)}</div>
        </div>
    </div>

    <div class="kpis">
        <div class="kpi"><div class="l">Total Jobs</div><div class="v">${s.nonDeliveryJobs}</div></div>
        <div class="kpi blue"><div class="l">Total Deliveries</div><div class="v">${s.deliveries}</div>
            <div style="font-size:7.5px;color:${T('surface', 500)};margin-top:1px">Collections ${money(s.deliveryCollections)}</div></div>
        <div class="kpi"><div class="l">Total Revenue</div><div class="v t-emerald">${money(s.paymentsTotal)}</div>
            <div style="font-size:7.5px;color:${T('surface', 500)};margin-top:1px">PU Payments + Dest Balance: ${s.nonDeliveryJobs} Jobs (${money(s.paymentsTotal - s.deliveryCollections)}) + ${s.deliveries} Deliveries (${money(s.deliveryCollections)})</div></div>
        <div class="kpi rose"><div class="l">Total Expenses</div><div class="v" style="color:${T('alert', 700)}">${money(s.expenses)}</div>
            <div style="font-size:7.5px;color:${T('surface', 500)};margin-top:1px">Diesel ${money(s.diesel)} &middot; Hotel ${money(s.hotel)} &middot; Rentals ${money(s.rental.total)} &middot; Warehouse ${money(s.warehouse.total)}</div></div>
    </div>

    <div class="sec">Summary</div>
    ${breakdown}
    ${payments}
    ${official}
    <div class="grid2">${rental}${warehouse}</div>

    <div class="pagebreak"></div>
    <div class="sec" style="margin-top:0">Detailed Records<small>${esc(periodText(data.start, data.end))}</small></div>
    ${detailSections(data, s).map(pdfDetailSection).join('')}

    <div class="foot"><span>Our System &middot; Enterprise Moving &amp; Logistics Management</span><span>${esc(periodText(data.start, data.end))}</span></div>
    <script>
        window.onload = function () { setTimeout(function () { window.print(); }, 400); };
    <\/script>
</div>
</body>
</html>`;
    }

    function exportOfficialPDF() {
        const data = getReportData();
        const s = computeSummary(data);
        // Open the report as a real page (blob URL) instead of writing into an empty
        // "about:blank" window: phone browsers often print that empty window as a blank page.
        const blob = new Blob([buildPdfHTML(data, s)], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const printWindow = window.open(url, '_blank');
        if (!printWindow) {
            URL.revokeObjectURL(url);
            WDialog.alert('The PDF window was blocked by the browser. Please allow pop-ups for this site and try again.');
            return;
        }
        setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        if (window.WathekLog) window.WathekLog('Reports', 'Official PDF Report', 'Saved as PDF - ' + periodText(data.start, data.end));
    }

    // ==========================================
    // 10. EXPORTS (names used by the other files)
    // ==========================================
    window.parseCurrency = parseMoney;
    window.formatCleanNumber = fmt;
    window.parseLocalDate = parseLocalDate;
    window.switchReportMode = switchReportMode;
    window.applyReportFilters = applyReportFilters;
    window.filterReportData = applyReportFilters;
    window.resetReportFilters = resetReportFilters;
    window.renderReportsTab = renderReportsTab;
    window.exportOfficialPDF = exportOfficialPDF;
    window.updateOfficialReportSummaryCards = function () { renderCards(computeSummary(getReportData())); };
    window.generateSummaryReportData = function () { renderActive('summary'); };
    window.populateSummaryTables = function () { renderActive('summary'); };
    window.generateDetailedReportData = function () { renderActive('detailed'); };
    window.renderMonthlyTableWrapper = function () { setHTML('monthlyRevenueContainer', breakdownHTML(computeSummary(getReportData()))); };
    window.generateMonthlyRevenueTableHTML = function () { return breakdownHTML(computeSummary(getReportData())); };
    window.generatePaymentMethodSummaryTableHTML = function () { return paymentHTML(computeSummary(getReportData())); };
    window.generateOfficialSummaryTable = function () { return officialHTML(computeSummary(getReportData())); };
    window.generateTruckRentalSummaryTableHTML = function () {
        const s = computeSummary(getReportData());
        return { count: s.rental.count, totalDays: s.rental.days, sumCash: s.rental.cash, sumOther: s.rental.other, grandTotal: s.rental.total, html: rentalSummaryHTML(s) };
    };
    window.generateWarehouseSummaryTableHTML = function () {
        const s = computeSummary(getReportData());
        return { count: s.warehouse.count, sumCash: s.warehouse.cash, sumOthers: s.warehouse.other, grandTotal: s.warehouse.total, html: warehouseSummaryHTML(s) };
    };

    // Used by the Cash Box screen so its numbers follow exactly the same rules as this report
    window.WathekCalc = {
        toDateKey: toDateKey, computeSummary: computeSummary, detectMethod: detectMethod, firstNumber: firstNumber,
        parseMoney: parseMoney, rentalPayType: rentalPayType, warehousePayType: warehousePayType
    };

    // Test hook (not used by the app)
    window.__reportsInternals = { toDateKey: toDateKey, getReportData: getReportData, computeSummary: computeSummary, buildPdfHTML: buildPdfHTML };
})();
