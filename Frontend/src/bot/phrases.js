/**
 * How staff ask for each guide or page: en = English, ar = Egyptian Arabic, franco = Franco-Arabic.
 * Guide titles are matched as well, so only list wording the title does not already cover.
 * Hamza, tashkeel, ة/ه, "ال" and filler such as "I want to" / "عايز" / "ezay" are ignored when matching.
 */
export const PHRASES = {
  // Getting around
  'getting-around': { en: ['find my way', 'how to use the app', 'search for a member'], ar: ['التنقل في السيستم', 'ادور على عضو', 'استخدم السيستم'], franco: ['adawar 3ala 3odw', 'asta5dem el system'] },
  'your-account': { en: ['change my password', 'edit my profile', 'sign out', 'connect my whatsapp'], ar: ['تغيير الباسورد', 'اغير كلمة السر', 'تسجيل خروج', 'اربط الواتساب'], franco: ['a8ayar el password', 'asagel 5orog', 'arbot el whatsapp'] },
  notifications: { en: ['my notifications', 'what did i miss'], ar: ['التنبيهات', 'في جديد'], franco: ['el esh3arat', 'eh el gdeed'] },
  inbox: { en: ['reply to messages', 'whatsapp chats', 'customer messages'], ar: ['الرسايل', 'ارد على الرسايل', 'محادثات الواتساب'], franco: ['el rasayel', 'arod 3ala el rasayel'] },
  'connect-channels': { en: ['link a whatsapp number to the inbox', 'connected numbers'], ar: ['ربط رقم واتساب بالانبوكس', 'الارقام المربوطة'], franco: ['arbot rakam el inbox'] },

  // Front desk
  'check-in': { en: ['check in a member', 'scan a qr', 'member arrived', 'attendance scan'], ar: ['تسجيل دخول عضو', 'اسجل حضور', 'اعمل تشيك ان'], franco: ['check in 3odw', 'asagel 7odoor', 'asagel do5ol'] },
  'member-directory': { en: ['members', 'all members', 'member list', 'find a member'], ar: ['الاعضاء', 'كل الاعضاء', 'قائمة الاعضاء'], franco: ['kol el a3da2', 'el a3da2'] },
  'add-member': { en: ['add member', 'add person', 'add guest', 'new member', 'new guest', 'register a member', 'create a member', 'sign up a new member'], ar: ['اضافة عضو', 'اضيف عضو', 'ضيف عضو جديد', 'عضو جديد', 'تسجيل عضو جديد', 'اسجل عضو', 'اضافة زائر', 'جيست جديد'], franco: ['add 3odw', 'adeef 3odw', 'adif 3odw gdeed', '3odw gdeed', 'asagel 3odw', 'guest gdeed'] },
  'add-guest': { en: ['add member', 'add person', 'add guest', 'new member', 'new guest', 'new lead', 'register a member', 'create a member', 'sign up a new member'], ar: ['اضافة عضو', 'اضيف عضو', 'ضيف عضو جديد', 'عضو جديد', 'تسجيل عضو جديد', 'اسجل عضو', 'اضيف زائر', 'جيست جديد', 'ليد جديد'], franco: ['add 3odw', 'adeef 3odw', 'adif 3odw gdeed', '3odw gdeed', 'asagel 3odw', 'guest gdeed', 'lead gdeed'] },
  contacts: { en: ['staff phone numbers', 'call a colleague'], ar: ['ارقام الموظفين', 'تليفونات الموظفين'], franco: ['arkam el mowazafeen', 'telefonat el staff'] },
  maintenance: { en: ['broken machine', 'equipment maintenance', 'cleaning checklist'], ar: ['صيانة الاجهزة', 'جهاز عطلان', 'الصيانة'], franco: ['seyanet el aghza', 'gehaz 3atlan', 'el seyana'] },

  // Bar & Shop
  'retail-pos': { en: ['sell a product', 'bar and shop', 'sell a drink', 'cashier'], ar: ['ابيع منتج', 'البار والمتجر', 'الكاشير', 'بيع مشروب'], franco: ['abee3 montag', 'el cashier', 'el bar'] },
  'retail-products': { en: ['add a product', 'update stock', 'product prices'], ar: ['اضافة منتج', 'المخزون', 'اسعار المنتجات'], franco: ['adeef montag', 'el ma5zoon', 'as3ar el montagat'] },
  'retail-reports': { en: ['shop revenue', 'bar revenue'], ar: ['ايراد المحل', 'المحل باع كام', 'ايراد البار'], franco: ['erad el ma7al', 'el ma7al ba3 kam'] },
  'retail-sales': { en: ['shop sales history', 'shop receipts', 'refund a product'], ar: ['فواتير المحل', 'مبيعات المحل', 'مرتجع منتج'], franco: ['mabe3at el ma7al', 'fawateer el ma7al'] },
  'retail-vendors': { en: ['suppliers', 'vendor payouts', 'add a vendor'], ar: ['الموردين', 'مستحقات الموردين', 'اضافة مورد'], franco: ['el mowaredeen', 'el vendors'] },

  // Sales
  'sales-dashboard': { en: ['my sales numbers', 'sales overview', 'how much did i sell'], ar: ['داشبورد المبيعات', 'مبيعاتي', 'بعت كام'], franco: ['mabe3aty', 'be3t kam', 'dashboard el sales'] },
  'my-members': { en: ['my members', 'my leads', 'my guests'], ar: ['اعضائي', 'العملاء بتوعي', 'الليدز بتاعتي'], franco: ['el 3omala bto3y', 'el leads bta3ty'] },
  'my-call-center': { en: ['call center', 'my calls', 'who should i call'], ar: ['الكول سنتر', 'مكالماتي', 'اكلم مين'], franco: ['akalem meen', 'mokalmaty', 'call center'] },
  'manager-call-center': { en: ['call center', 'team calls', 'sales team call notes'], ar: ['الكول سنتر', 'مكالمات التيم', 'مكالمات السيلز'], franco: ['mokalmat el team', 'call center'] },
  'sales-requests': { en: ['change sales rep requests', 'takeover requests', 'approve member assignment'], ar: ['طلبات تغيير السيلز', 'طلبات نقل الاعضاء للسيلز'], franco: ['talabat ta8yeer el sales'] },
  packages: { en: ['create a package', 'new package', 'add a package to the catalog', 'edit package price', 'membership prices'], ar: ['باقة جديدة', 'اعمل باكدج جديد', 'اسعار الباقات', 'تعديل سعر باقة', 'الباقات'], franco: ['package gdeed', 'as3ar el packages', 'el packages'] },
  'whatsapp-templates': { en: ['message templates', 'create a whatsapp template'], ar: ['رسايل الواتساب الجاهزة', 'قالب واتساب جديد', 'تمبلت واتساب'], franco: ['template whatsapp gdeed', 'rasayel el whatsapp el gahza'] },
  'import-members': { en: ['import members from excel', 'upload an excel sheet', 'bulk add members'], ar: ['استيراد من اكسيل', 'ارفع شيت اكسيل', 'ادخل اعضاء من شيت'], franco: ['arfa3 sheet excel', 'import excel'] },

  // Sessions
  'manage-sessions': { en: ['add a class', 'new session type', 'manage classes'], ar: ['اضافة حصة', 'كلاس جديد', 'انواع الحصص'], franco: ['class gdeed', 'adeef 7essa'] },
  'session-categories': { en: ['class categories'], ar: ['تصنيفات الحصص', 'انواع الكلاسات'], franco: ['categories el classes'] },
  'session-schedule': { en: ['class schedule', 'timetable', 'schedule a class'], ar: ['جدول الكلاسات', 'مواعيد الحصص', 'مواعيد الكلاسات'], franco: ['gadwal el classes', 'mawa3eed el classes'] },
  'drop-in-pricing': { en: ['day pass price', 'single session price'], ar: ['سعر الحصة الواحدة', 'سعر اليوم الواحد'], franco: ['se3r el drop in', 'se3r el yom el wa7ed'] },
  'drop-ins': { en: ['day pass', 'walk in for one day', 'single visit'], ar: ['يوم واحد', 'دروب ان', 'زيارة واحدة'], franco: ['yom wa7ed', 'drop in'] },

  // Coaching
  'coach-dashboard': { en: ['my coaching numbers', 'coach home'], ar: ['داشبورد الكوتش'], franco: ['dashboard el coach'] },
  'coach-members': { en: ['my members', 'members', 'my trainees'], ar: ['المتدربين بتوعي', 'الاعضاء', 'اعضائي'], franco: ['el motadarebeen', 'el a3da2'] },
  'coach-checkin': { en: ['check in a pt session', 'deduct a session', 'check in a member'], ar: ['تسجيل حصة', 'اخصم حصة', 'تسجيل حضور جلسة'], franco: ['a5sem 7essa', 'asagel session', 'check in 3odw'] },
  'coach-transfers': { en: ['members transferred to me', 'my transfers'], ar: ['الاعضاء المحولين ليا', 'تحويلاتي'], franco: ['el members el met7awleen', 'ta7welaty'] },
  'coach-attendance': { en: ['busy hours', 'peak hours'], ar: ['ساعات الزحمة', 'الجيم بيزحم امتى'], franco: ['sa3at el za7ma', 'el gym zahma emta'] },
  'coach-team': { en: ['my coaches', 'coaches list'], ar: ['الكوتشات', 'المدربين', 'فريق الكوتشات'], franco: ['el coaches', 'team el coaches'] },
  'coach-targets': { en: ['set a coach target'], ar: ['تارجت الكوتش', 'تارجت المدربين'], franco: ['target el coach', 'target el coaches'] },
  'create-coach': { en: ['add a coach', 'new coach'], ar: ['اضافة كوتش', 'كوتش جديد', 'مدرب جديد'], franco: ['coach gdeed', 'adeef coach'] },

  // Tasks
  'tasks-hub': { en: ['tasks', 'tasks page'], ar: ['المهام', 'التاسكات'], franco: ['el tasks', 'el maham'] },
  'assign-tasks': { en: ['assign a task', 'give someone a task', 'assign members to a coach'], ar: ['اضافة مهمة', 'ادي تاسك لحد', 'توزيع المهام', 'اوزع الاعضاء على الكوتشات'], franco: ['task gdeeda', 'awaza3 el tasks', 'a3ayen task'] },
  'my-tasks': { en: ['my tasks today', 'what do i need to do today'], ar: ['مهامي النهارده', 'التاسكات بتاعتي'], franco: ['el tasks bta3ty', 'mahamy el naharda'] },

  // Accounting
  'accounting-dashboard': { en: ['income overview', 'accounting home'], ar: ['داشبورد الحسابات', 'الايرادات', 'الحسابات'], franco: ['el 7esabat', 'el eradat'] },
  contracts: { en: ['contracts', 'find a contract', 'invoices'], ar: ['العقود', 'عقد عضو', 'الفواتير'], franco: ['el 3o2ood', '3a2d 3odw', 'el fawateer'] },
  'package-requests': { en: ['approve a package', 'pending approvals', 'discount requests'], ar: ['الموافقات', 'طلبات الباقات', 'طلبات الخصم', 'اوافق على باقة'], franco: ['el mowaf2at', 'talabat el packages', 'talabat el 5asm'] },
  targets: { en: ['set sales targets', 'monthly target', 'targets'], ar: ['التارجت', 'تارجت السيلز', 'تارجت الشهر'], franco: ['el target', 'target el sales', 'target el shahr'] },

  // Reports
  reports: { en: ['reports', 'all reports'], ar: ['التقارير', 'كل التقارير'], franco: ['el ta2areer', 'el reports'] },
  analytics: { en: ['charts and trends', 'gym numbers'], ar: ['ارقام الجيم', 'احصائيات'], franco: ['arkam el gym', 'e7sa2eyat'] },
  'report-guests': { en: ['guest report', 'list of guests', 'leads report'], ar: ['تقرير الزوار', 'الجيستات', 'ليدز'], franco: ['el guests', 'ta2reer el guests'] },
  'report-members': { en: ['members report', 'member records report'], ar: ['تقرير الاعضاء'], franco: ['ta2reer el a3da2'] },
  'report-imported': { en: ['who was imported', 'imported list'], ar: ['الاعضاء اللي اترفعوا من الشيت', 'المستوردين'], franco: ['el members el imported'] },
  'report-executive': { en: ['summary of the gym', 'kpi summary'], ar: ['ملخص الجيم', 'الملخص التنفيذي'], franco: ['mola5as el gym'] },
  'report-churn': { en: ['members who left', 'churn report', 'who did not renew'], ar: ['الاعضاء اللي مشيوا', 'مين مجددش'], franco: ['meen magadedsh', 'el nas el meshyet'] },
  'report-forecast': { en: ['expected revenue', 'next month revenue'], ar: ['الايراد المتوقع', 'هندخل كام الشهر الجاي'], franco: ['el erad el motawaka3', 'el forecast'] },
  'report-cohorts': { en: ['how long members stay', 'retention'], ar: ['الاعضاء بيكملوا قد ايه', 'الاحتفاظ بالاعضاء'], franco: ['el a3da2 bykamelo ad eh', 'retention'] },
  'report-attendance': { en: ['attendance report', 'busy hours', 'peak hours'], ar: ['تقرير الحضور', 'ساعات الزحمة', 'الجيم بيزحم امتى'], franco: ['ta2reer el 7odoor', 'sa3at el za7ma', 'el gym zahma emta'] },
  'report-funnel': { en: ['guests who became members', 'conversion rate'], ar: ['نسبة التحويل', 'كام جيست اشترك'], franco: ['kam guest eshtarak', 'nesbet el conversion'] },

  // Admin
  management: { en: ['management page', 'admin tools'], ar: ['الادارة', 'صفحة الادارة'], franco: ['el edara', 'el management'] },
  'owner-dashboard': { en: ['main dashboard', 'home dashboard'], ar: ['الداشبورد', 'الصفحة الرئيسية'], franco: ['el dashboard', 'el dashboard el ra2eseya'] },
  teams: { en: ['staff list', 'all staff', 'employees'], ar: ['الموظفين', 'كل الموظفين', 'الفريق'], franco: ['el mowazafeen', 'kol el staff'] },
  'access-control': { en: ['permissions', 'who can see what', 'change staff access'], ar: ['صلاحيات الموظفين', 'ادي صلاحية', 'اشيل صلاحية'], franco: ['el sala7eyat', 'adi sala7eya'] },
  'gym-settings': { en: ['change the logo', 'gym branding', 'add a branch', 'settings'], ar: ['الاعدادات', 'اغير اللوجو', 'اضافة فرع', 'فرع جديد'], franco: ['el e3dadat', 'a8ayar el logo', 'far3 gdeed', 'settings'] },

  // Member profile
  'member-profile': { en: ['open a member profile', 'member details', 'member qr code'], ar: ['بروفايل العضو', 'بيانات عضو', 'افتح ملف عضو'], franco: ['profile el 3odw', 'byanat el 3odw'] },
  'member-personal': { en: ['edit a member', 'change member phone', 'update member details'], ar: ['تعديل بيانات عضو', 'اغير رقم تليفون عضو', 'اعدل عضو'], franco: ['a3adel 3odw', 'a8ayar rakam el 3odw'] },
  'member-packages': { en: ['renew a membership', 'renew a package', 'member subscription'], ar: ['تجديد اشتراك', 'اجدد لعضو', 'اشتراك العضو'], franco: ['tagdeed eshterak', 'agaded le 3odw', 'eshterak el 3odw'] },
  'request-package': { en: ['sell a package', 'give a member a package', 'ask for a discount', 'request an exception'], ar: ['بيع باقة', 'طلب باقة لعضو', 'طلب استثناء', 'اطلب خصم'], franco: ['abee3 package', 'atlob package', 'atlob 5asm'] },
  'upgrade-package': { en: ['upgrade a membership', 'change a member package'], ar: ['ترقية باقة', 'تغيير باقة العضو', 'اعمل ابجريد'], franco: ['upgrade package', 'a8ayar el package'] },
  'refund-package': { en: ['refund', 'refund a member', 'give money back', 'refund a membership'], ar: ['استرجاع فلوس', 'ارجع فلوس عضو', 'مرتجع', 'ريفاند'], franco: ['refund', 'araga3 feloos', 'refund le 3odw'] },
  'payment-plans': { en: ['pay an installment', 'collect a deposit', 'remaining payment'], ar: ['دفع قسط', 'الاقساط', 'تحصيل عربون', 'باقي الفلوس'], franco: ['adfa3 kest', 'el a2sat', 'ba2y el feloos'] },
  'cancel-package': { en: ['cancel a membership', 'cancel a subscription'], ar: ['الغاء اشتراك', 'الغي باقة', 'كنسل اشتراك'], franco: ['al8y eshterak', 'cancel eshterak', 'cancel package'] },
  'transfer-package': { en: ['transfer a membership', 'move a package to another member'], ar: ['نقل اشتراك', 'تحويل باقة لعضو تاني', 'تنازل عن اشتراك'], franco: ['an2el eshterak', 'a7awel package', 'tanazol 3an eshterak'] },
  'private-sessions': { en: ['add pt sessions', 'sell personal training', 'private training'], ar: ['حصص برايفت', 'اضافة حصص بي تي', 'تدريب شخصي'], franco: ['7esas private', 'adeef pt', 'sessions private'] },
  'member-freeze': { en: ['freeze', 'freeze a member', 'pause a membership', 'unfreeze'], ar: ['تجميد', 'تجميد عضو', 'اجمد اشتراك', 'فريز', 'وقف اشتراك'], franco: ['tagmeed', 'tagmid', 'agamed 3odw', 'freeze 3odw', 'y freeze'] },
  'member-call-notes': { en: ['write a call note', 'log a call'], ar: ['اكتب ملاحظة مكالمة', 'اسجل مكالمة'], franco: ['asagel mokalma', 'note mokalma'] },
  'member-coach-notes': { en: ['write a coach note', 'training notes'], ar: ['اكتب ملاحظة تدريب', 'نوتس الكوتش'], franco: ['note el coach', 'notes el tamreen'] },
  'member-invitations': { en: ['invite a friend', 'use an invitation'], ar: ['دعوة صديق', 'استخدم دعوة', 'انفيتيشن'], franco: ['da3wet sadeeq', 'invitation'] },
  'member-alerts': { en: ['add an alert to a member', 'warn the desk about a member'], ar: ['اضافة تنبيه لعضو', 'احط تنبيه'], franco: ['a7ot alert', 'tanbeeh 3ala 3odw'] },
  'member-files': { en: ['upload a member id', 'member documents'], ar: ['ارفع بطاقة عضو', 'ورق العضو', 'مستندات العضو'], franco: ['arfa3 betaqa', 'wara2 el 3odw'] },
  'member-checkins': { en: ['member attendance', 'when did a member visit'], ar: ['حضور العضو', 'العضو جه امتى'], franco: ['7odoor el 3odw', 'el 3odw geh emta'] },
  'member-activity': { en: ['who changed this member', 'member history log'], ar: ['مين عدل على العضو', 'سجل العضو'], franco: ['meen 3adel 3ala el 3odw', 'log el 3odw'] },

  // Team tools and staff profiles
  'sales-team': { en: ['sales reps', 'how are the reps doing'], ar: ['فريق السيلز', 'السيلز', 'تيم السيلز'], franco: ['team el sales', 'el sales reps'] },
  'create-staff': { en: ['add staff', 'new employee', 'add a receptionist', 'add a sales rep', 'invite staff'], ar: ['اضافة موظف', 'موظف جديد', 'اضيف سيلز', 'اضافة ريسبشن'], franco: ['mowazaf gdeed', 'adeef mowazaf', 'staff gdeed'] },
  'quick-transfer': { en: ['move a member to another rep', 'change a member sales rep', 'change a member coach'], ar: ['نقل عضو لسيلز تاني', 'اغير السيلز بتاع عضو', 'اغير كوتش العضو'], franco: ['a8ayar el sales bta3 3odw', 'an2el 3odw', 'a8ayar coach el 3odw'] },
  'task-filter': { en: ['filter members', 'message many members', 'bulk whatsapp'], ar: ['فلترة الاعضاء', 'ابعت رسالة لاعضاء كتير'], franco: ['filter el a3da2', 'ab3at le kol el members'] },
  'my-subscriptions': { en: ['subscriptions i sold', 'what i sold'], ar: ['الاشتراكات اللي بعتها'], franco: ['el eshterakat el be3taha'] },
  'sales-rep-profile': { en: ['open a sales rep', 'one sales rep performance'], ar: ['بروفايل السيلز', 'اداء مندوب'], franco: ['profile el sales'] },
  'receptionist-profile': { en: ['open a receptionist'], ar: ['بروفايل الريسبشن'], franco: ['profile el reception'] },
  'coach-profile': { en: ['open a coach', 'one coach performance'], ar: ['بروفايل الكوتش', 'اداء كوتش'], franco: ['profile el coach'] },
  'roster-profile': { en: ['open a staff member', 'one employee areas'], ar: ['بروفايل موظف', 'ملف موظف'], franco: ['profile mowazaf'] },

  // Pages that have no guide yet
  'page.expiring': { en: ['expiring members', 'who needs to renew', 'memberships ending soon', 'renewals due'], ar: ['الاشتراكات اللي هتخلص', 'مين اشتراكه هيخلص', 'مين محتاج يجدد', 'التجديدات'], franco: ['meen hay5las', 'el eshterakat el hate5las', 'meen hayegaded'] },
  'page.expired': { en: ['expired members', 'lost members'], ar: ['الاشتراكات المنتهية', 'اشتراكهم خلص'], franco: ['eshterakhom 5eles', 'el expired'] },
  'page.app-inbox': { en: ['member app requests', 'app orders', 'instapay payments from the app'], ar: ['طلبات الابلكيشن', 'اوردرات الاعضاء'], franco: ['talabat el app', 'orders el app'] },
  'page.app-notifications': { en: ['send a push notification', 'notify members on the app'], ar: ['ابعت اشعار للاعضاء', 'اشعارات الابلكيشن'], franco: ['ab3at notification', 'esh3ar lel a3da2'] },
  'page.task-requests': { en: ['approve task assignments', 'task approvals'], ar: ['الموافقة على توزيع المهام', 'طلبات المهام'], franco: ['talabat el tasks'] },
  'page.coach-classes': { en: ['my classes', 'who is booked in my class', 'class attendance'], ar: ['كلاساتي', 'حصصي', 'مين حاجز في الكلاس'], franco: ['el classes bta3ty', 'meen 7agez'] },
  'page.pt-clients': { en: ['my clients', 'pt clients', 'make a workout plan', 'nutrition plan'], ar: ['عملائي', 'اعمل برنامج تمرين', 'نظام غذائي', 'عملاء البرايفت'], franco: ['el clients bto3y', 'program tamreen', 'nezam 8eza2y'] },
  'page.foods': { en: ['food database', 'add a food', 'calories'], ar: ['الاكل', 'اضافة اكلة', 'سعرات'], franco: ['el akl', 'adeef akla', 'so3rat'] },
  'page.exercises': { en: ['exercise library', 'add an exercise'], ar: ['التمارين', 'اضافة تمرين', 'مكتبة التمارين'], franco: ['el tamareen', 'adeef tamreen'] },
  'page.adherence': { en: ['who is following the plan', 'client adherence'], ar: ['مين ماشي على البرنامج', 'التزام العملاء'], franco: ['meen mashy 3ala el program', 'eltezam el clients'] },

  // Questions answered with numbers. Leave dates out: "last week" is read separately.
  'data.revenue': { en: ['how much did the gym make', 'how much did we make', 'sales', 'how much money did we make', 'how much did we earn', 'gym revenue', 'total revenue', 'revenue', 'how much money came in', 'gym income'], ar: ['الجيم عمل كام', 'المبيعات', 'الجيم دخل كام', 'الجيم كسب كام', 'عملنا كام', 'دخلنا كام', 'كسبنا كام', 'ايراد الجيم', 'الايراد كام', 'دخل الجيم'], franco: ['el gym 3amal kam', 'el mabe3at', 'el gym da5al kam', 'el gym keseb kam', '3amalna kam', 'da5alna kam', 'erad el gym', 'el erad kam'] },
  'data.counted': { en: ['what is counted', 'what is included in revenue', 'how is revenue calculated', 'what does the revenue include'], ar: ['بتحسب ايه', 'ايه اللي محسوب', 'الايراد محسوب ازاي', 'الايراد فيه ايه'], franco: ['bte7seb eh', 'eh el ma7soob', 'el erad ma7soob ezay'] },
  'data.expiring': { en: ['how many memberships are expiring', 'how many memberships end', 'memberships expiring soon', 'who is expiring', 'expiring memberships'], ar: ['كام اشتراك هيخلص', 'كام عضو هيخلص اشتراكه', 'عدد الاشتراكات اللي هتخلص', 'مين هيخلص'], franco: ['kam eshterak hay5las', 'kam 3odw hay5las', '3adad el eshterakat el hate5las'] },
  'data.new-members': { en: ['how many people joined', 'how many new members', 'how many members joined', 'number of new members', 'new joins'], ar: ['كام عضو جديد', 'كام واحد اشترك', 'عدد الاعضاء الجداد', 'كام عضو انضم'], franco: ['kam 3odw gdeed', 'kam wa7ed eshtarak', '3adad el a3da2 el gdad'] },
  'data.check-ins': { en: ['how many check ins', 'how many visits', 'how many people came', 'number of check ins', 'attendance'], ar: ['كام تشيك ان', 'كام واحد حضر', 'كام واحد جه', 'عدد مرات الحضور', 'الحضور كام', 'الحضور'], franco: ['kam check in', 'kam wa7ed 7adar', 'kam wa7ed geh', 'el 7odoor kam'] },
  'data.visitors': { en: ['how many different people visited', 'unique visitors', 'how many different members came'], ar: ['كام شخص مختلف جه', 'كام عضو مختلف حضر'], franco: ['kam sha5s mo5talef geh', 'kam 3odw mo5talef 7adar'] },
  'data.active-members': { en: ['how many active members', 'how many members do we have', 'number of active members', 'active members'], ar: ['كام عضو شغال', 'عندنا كام عضو', 'كام عضو نشط', 'عدد الاعضاء النشطين'], franco: ['kam 3odw active', '3andena kam 3odw', '3adad el a3da2 el active'] },
  'data.membership-sales': { en: ['membership sales', 'how much did we sell in memberships', 'package sales total'], ar: ['مبيعات الاشتراكات', 'بعنا اشتراكات بكام', 'مبيعات الباقات كام'], franco: ['mabe3at el eshterakat', 'be3na eshterakat bkam'] },
  'data.pt-sales': { en: ['pt sales', 'how much did pt make', 'personal training sales', 'personal training revenue'], ar: ['مبيعات البرايفت', 'البرايفت عمل كام', 'ايراد البرايفت'], franco: ['mabe3at el private', 'el private 3amal kam', 'erad el private'] },
  'data.pt-sold': { en: ['how many pt sessions sold', 'pt sessions sold'], ar: ['كام حصة برايفت اتباعت', 'بعنا كام حصة برايفت'], franco: ['kam 7essa private etba3et', 'be3na kam 7essa private'] },
  'data.pt-used': { en: ['how many pt sessions used', 'pt sessions used', 'how many pt sessions were done'], ar: ['كام حصة برايفت اتعملت', 'كام حصة برايفت اتاخدت'], franco: ['kam 7essa private et3amalet', 'kam 7essa private eta5det'] },
  'data.refunds': { en: ['how much did we refund', 'total refunds', 'how much money did we give back', 'refunds total'], ar: ['رجعنا فلوس بكام', 'اجمالي المرتجعات', 'المرتجعات كام'], franco: ['raga3na feloos bkam', 'total el refunds', 'el refunds kam'] },
  'data.discounts': { en: ['how much discount did we give', 'total discounts', 'discounts given'], ar: ['عملنا خصومات بكام', 'اجمالي الخصومات', 'الخصومات كام'], franco: ['3amalna 5asm bkam', 'total el 5osomat', 'el 5osomat kam'] },
  'data.renewal-rate': { en: ['renewal rate', 'how many members renewed', 'what share of members renew'], ar: ['نسبة التجديد', 'كام عضو جدد', 'معدل التجديد'], franco: ['nesbet el tagdeed', 'kam 3odw gaded'] },
  'data.churn': { en: ['how many members left', 'how many members did we lose', 'how many did not renew'], ar: ['كام عضو مشي', 'خسرنا كام عضو', 'كام عضو مجددش'], franco: ['kam 3odw meshy', '5serna kam 3odw', 'kam 3odw magadedsh'] },
  'data.people-added': { en: ['how many people were added', 'how many guests were added', 'how many leads did we get', 'people added'], ar: ['كام شخص اتضاف', 'كام زائر اتضاف', 'جالنا كام ليد', 'كام جيست جديد'], franco: ['kam sha5s etdaf', 'galena kam lead', 'kam guest etdaf'] },
  'data.converted': { en: ['how many guests became members', 'how many guests converted', 'how many leads converted'], ar: ['كام زائر بقى عضو', 'كام جيست بقى عضو', 'كام ليد اتحول'], franco: ['kam guest ba2a 3odw', 'kam lead et7awel'] },
  'data.best-sales-day': { en: ['best day for sales', 'best sales day', 'average sales per day', 'daily sales average'], ar: ['احسن يوم في المبيعات', 'اعلى يوم مبيعات', 'متوسط المبيعات في اليوم'], franco: ['a7san yom mabe3at', 'motawaset el mabe3at fel yom'] },
  'data.best-check-in-day': { en: ['busiest day', 'which day was the busiest', 'average check ins per day', 'day with the most check ins'], ar: ['اكتر يوم زحمة', 'اكتر يوم حضور', 'متوسط الحضور في اليوم'], franco: ['aktar yom za7ma', 'aktar yom 7odoor', 'motawaset el 7odoor fel yom'] },
  'data.best-join-day': { en: ['best day for new members', 'average new members per day', 'which day did most people join'], ar: ['احسن يوم اشتراكات جديدة', 'اكتر يوم انضم فيه اعضاء', 'متوسط الاعضاء الجداد في اليوم'], franco: ['a7san yom eshterakat gdeeda', 'aktar yom a3da2 gdad'] },
  'data.forecast': { en: ['renewal forecast', 'how much will renewals bring', 'expected money from renewals'], ar: ['التجديدات هتدخل كام', 'توقع التجديدات', 'فلوس التجديدات المتوقعة'], franco: ['el tagdeedat hatda5al kam', 'tawako3 el tagdeedat'] },
  'data.at-risk': { en: ['who might leave', 'members at risk', 'who is about to leave', 'who stopped coming'], ar: ['مين ممكن يمشي', 'مين هيمشي', 'مين بطل ييجي', 'الاعضاء المعرضين للخسارة'], franco: ['meen momken yemshy', 'meen hayemshy', 'meen battal yegy'] },
  'data.pt-expiring': { en: ['pt sessions about to expire', 'unused pt sessions', 'which pt sessions expire soon'], ar: ['حصص برايفت هتخلص', 'حصص البرايفت اللي هتنتهي', 'حصص برايفت متاخدتش'], franco: ['7esas private hate5las', '7esas private mata5adetsh'] },
  'data.freezes-ending': { en: ['freezes ending today', 'whose freeze ends', 'who comes back from a freeze'], ar: ['مين تجميده هيخلص', 'التجميد اللي بيخلص', 'مين راجع من التجميد'], franco: ['meen tagmeedo hay5las', 'meen rage3 men el freeze'] },
  'data.next-steps': { en: ['what should i do next', 'what needs my attention', 'what should i focus on', 'any advice for the gym'], ar: ['اعمل ايه دلوقتي', 'ايه اللي محتاج متابعة', 'اركز على ايه', 'انصحني'], franco: ['a3mel eh delwa2ty', 'arakez 3ala eh', 'ensa7ny'] },
  'data.goals': { en: ['suggest goals', 'which goals should we set', 'suggest a goal for the gym'], ar: ['اقترح اهداف', 'ايه الاهداف المناسبة', 'اقترح هدف للجيم'], franco: ['eqtere7 ahdaf', 'eh el ahdaf el monasba'] },
  'data.summary': { en: ['how is the gym doing', 'how are we doing', 'how is business', 'give me a summary'], ar: ['الجيم عامل ايه', 'احنا عاملين ايه', 'الشغل عامل ايه', 'اديني ملخص'], franco: ['el gym 3amel eh', 'e7na 3amleen eh', 'el sho8l 3amel eh'] },
};
