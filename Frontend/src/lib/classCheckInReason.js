/** Plain-language reason a member can't be checked into the class. */
export function classCheckInReason(t, code, fallback) {
  switch (code) {
    case 'ALREADY_CHECKED_IN': return t('Already checked into this class');
    case 'CLASS_FULL': return t('This class is full');
    case 'CLASS_CANCELLED': return t('This class was cancelled');
    case 'CLASS_CHECKIN_NOT_OPEN': return t("Check-in for this class hasn't opened yet");
    case 'CLASS_CHECKIN_CLOSED': return t('Check-in for this class has closed');
    case 'NOT_CLASS_COACH': return t('You can only check members into your own classes');
    case 'NO_PACKAGE_FOR_CLASS': return t('No package that includes this class');
    case 'PACKAGE_EXPIRED': return t('Package for this class has expired');
    case 'PACKAGE_NOT_STARTED': return t("Package for this class hasn't started yet");
    case 'PACKAGE_NOT_VALID_AT_BRANCH': return t("Package can't be used at this branch");
    case 'NO_SESSION_CREDITS': return t('No class sessions left on the package');
    case 'CHECKIN_MEMBER_BLOCKED': return t('Member is blocked');
    case 'CHECKIN_MEMBER_SUSPENDED': return t('Member is suspended');
    case 'DROP_IN_AT_DESK': return t('Drop-in booking: not paid yet, pays at reception first');
    case 'MEMBER_NOT_FOUND': return t('Member not found');
    case 'SESSION_INACTIVE': return t("This class's session is no longer active");
    default: return fallback || t('Cannot check in');
  }
}
