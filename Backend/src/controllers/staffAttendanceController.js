const StaffShift = require("../models/StaffShift");
const StaffAttendance = require("../models/StaffAttendance");
const CompensationProfile = require("../models/CompensationProfile");
const { httpError } = require("../services/retailService");
const { assertMonthOpen } = require("../services/payroll/payrollRun");
const { monthOf, missedDays, todayKey } = require("../services/payroll/computePayslip");
const { arrivalStatus } = require("../services/payroll/attendance");
const { zonedLocalDateTimeUtc } = require("../utils/scheduleTime");
const { CAIRO_ZONE, addLocalDays } = require("../utils/revenueUtils");
const { handle, parsePeriod, visibleStaff, assertVisible, assertNotSelf, audit } = require("./payrollController");

const KEY = "staff_attendance";

/** Today's record, or last night's still-open one for a shift that crosses midnight. */
const openRecordFilter = (userId, today) => ({
    userId, date: { $gte: addLocalDays(today, -1) }, clockIn: { $ne: null }, clockOut: null,
});

const getMyAttendance = handle(async (req, res) => {
    const today = todayKey();
    const [todayRecord, open, shift] = await Promise.all([
        StaffAttendance.findOne({ userId: req.user.id, date: today }).lean(),
        StaffAttendance.findOne(openRecordFilter(req.user.id, today)).sort({ date: -1 }).lean(),
        StaffShift.findOne({ userId: req.user.id }).lean(),
    ]);
    res.json({ today, record: todayRecord, open, shift });
});

const clockIn = handle(async (req, res) => {
    const now = new Date();
    const date = todayKey(now);
    const shift = await StaffShift.findOne({ userId: req.user.id }).lean();
    try {
        const record = await StaffAttendance.create({
            userId: req.user.id,
            date,
            clockIn: now,
            ...arrivalStatus(shift, date, now),
            source: "self",
            locationId: req.locationScope?.locationId || null,
        });
        res.status(201).json({ record });
    } catch (error) {
        if (error?.code === 11000) throw httpError(409, "You already have an attendance record for today");
        throw error;
    }
});

const clockOut = handle(async (req, res) => {
    const now = new Date();
    const record = await StaffAttendance.findOneAndUpdate(
        openRecordFilter(req.user.id, todayKey(now)),
        { $set: { clockOut: now } },
        { new: true, sort: { date: -1 } },
    ).lean();
    if (!record) throw httpError(409, "Clock in first");
    res.json({ record });
});

/** One month of records, plus the scheduled days nobody clocked in (`missed`). */
const listAttendance = handle(async (req, res) => {
    const period = parsePeriod(req.query.period);
    const month = monthOf(period);
    const today = todayKey();
    const staff = await visibleStaff(req, KEY);
    const ids = { userId: { $in: staff.map((user) => user._id) } };
    const [records, shifts, profiles] = await Promise.all([
        StaffAttendance.find({ ...ids, date: { $gte: month.from, $lte: month.to } }).sort({ date: -1 }).lean(),
        StaffShift.find(ids).lean(),
        CompensationProfile.find(ids).select("userId effectiveFrom baseSalary").sort({ effectiveFrom: 1 }).lean(),
    ]);
    const of = (rows, userId) => rows.filter((row) => String(row.userId) === String(userId));
    const missed = shifts.flatMap((shift) => {
        const versions = of(profiles, shift.userId);
        const recordedDays = new Set(of(records, shift.userId).map((record) => record.date));
        return missedDays({
            versions: versions.length ? versions : [{ effectiveFrom: shift.startsOn, baseSalary: 1 }],
            shift, recordedDays, period, today,
        }).map((date) => ({ userId: shift.userId, date }));
    });
    res.json({
        records,
        missed,
        shifts,
        staff: staff.map((user) => ({ _id: user._id, name: user.name, role: user.role, disabled: user.disabled })),
    });
});

/** Add or correct one person's day. */
const correctAttendance = handle(async (req, res) => {
    const { userId, date, status, note } = req.body;
    const user = await assertVisible(req, userId, KEY);
    assertNotSelf(req, userId);
    if (date > todayKey() && !["leave", "excused"].includes(status)) {
        throw httpError(400, "Only leave or an excused day can be set in the future");
    }
    await assertMonthOpen(date.slice(0, 7));

    const worked = ["present", "late"].includes(status);
    const at = (time, day = date) => zonedLocalDateTimeUtc(day, time, CAIRO_ZONE);
    const clockInAt = worked && req.body.clockIn ? at(req.body.clockIn) : null;
    let clockOutAt = worked && req.body.clockOut ? at(req.body.clockOut) : null;
    if (clockInAt && clockOutAt && clockOutAt <= clockInAt) clockOutAt = at(req.body.clockOut, addLocalDays(date, 1));

    let lateMinutes = 0;
    if (status === "late") {
        lateMinutes = req.body.lateMinutes;
        if (!lateMinutes && clockInAt) {
            const shift = await StaffShift.findOne({ userId }).lean();
            lateMinutes = arrivalStatus(shift && { ...shift, graceMinutes: 0 }, date, clockInAt).lateMinutes;
        }
        if (!lateMinutes) throw httpError(400, "Enter how many minutes late");
    }

    const before = await StaffAttendance.findOne({ userId, date }).lean();
    const record = await StaffAttendance.findOneAndUpdate(
        { userId, date },
        { $set: { status, lateMinutes, note, clockIn: clockInAt, clockOut: clockOutAt, source: "manager", correctedBy: req.user.id } },
        { upsert: true, new: true, runValidators: true },
    ).lean();
    await audit(req, "staff_attendance_corrected", user._id, { name: user.name, date, before: before?.status || null, after: status, lateMinutes });
    res.json({ record });
});

const putShift = handle(async (req, res) => {
    const { userId, ...shift } = req.body;
    const user = await assertVisible(req, userId, KEY);
    assertNotSelf(req, userId);
    const saved = await StaffShift.findOneAndUpdate({ userId }, { $set: shift }, { upsert: true, new: true, runValidators: true }).lean();
    await audit(req, "staff_shift_updated", user._id, { name: user.name, ...shift });
    res.json({ shift: saved });
});

const deleteShift = handle(async (req, res) => {
    const user = await assertVisible(req, req.params.userId, KEY);
    assertNotSelf(req, user._id);
    const removed = await StaffShift.findOneAndDelete({ userId: user._id }).lean();
    if (!removed) throw httpError(404, "Shift not found");
    await audit(req, "staff_shift_deleted", user._id, { name: user.name });
    res.json({ message: "Shift deleted" });
});

module.exports = { getMyAttendance, clockIn, clockOut, listAttendance, correctAttendance, putShift, deleteShift };
