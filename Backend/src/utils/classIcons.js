// Icon keys a class can be given for the member app. null = the app picks one from the
// class name (classIcon() in the app; the dashboard previews it with the same words).
const CLASS_ICONS = [
    "strength", "cycling", "yoga", "boxing", "swimming", "dance",
    "running", "pilates", "kids", "cardio", "hiit", "sports",
];

/** The gym's schedule look from settings.memberApp. Before `look` existed it was an on/off switch. */
function scheduleLook(memberApp) {
    const schedule = memberApp?.schedule || {};
    if (["pictures", "icons", "plain"].includes(schedule.look)) return schedule.look;
    return schedule.showPictures === false ? "plain" : "pictures";
}

const OWN_LOOK = { show: "pictures", icons: "icons", hide: "plain" };

/** A class's look in the app: its own (show = pictures, icons, hide = plain) or the gym's (scheduleLook). */
function classLook(session, gymLook) {
    return OWN_LOOK[session.appPictures] || gymLook;
}

module.exports = { CLASS_ICONS, scheduleLook, classLook };
