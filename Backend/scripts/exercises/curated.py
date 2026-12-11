"""
The 150 exercises Forma curated by hand: English and Arabic names, Egyptian gym-floor aliases, muscles,
movement, equipment and tracking type. build_library.py merges them with free-exercise-db.

Each row: slug | English name | Arabic name | Arabic aliases (comma-separated) | primary muscle |
secondary muscles | movement | equipment | tracking | level | unilateral (u)
"""

ROWS = """
barbell_bench_press|Barbell Bench Press|ضغط صدر مستوي بالبار|بنش برس,بنش مستوي|chest|front_delts,triceps|push|barbell|reps_weight|beginner|
incline_barbell_bench_press|Incline Barbell Bench Press|ضغط صدر عالي بالبار|بنش عالي,انكلاين بار|chest|front_delts,triceps|push|barbell|reps_weight|intermediate|
decline_barbell_bench_press|Decline Barbell Bench Press|ضغط صدر سفلي بالبار|بنش مقلوب,ديكلاين|chest|triceps|push|barbell|reps_weight|intermediate|
dumbbell_bench_press|Dumbbell Bench Press|ضغط صدر مستوي بالدمبل|بنش دمبل|chest|front_delts,triceps|push|dumbbell|reps_weight|beginner|
incline_dumbbell_press|Incline Dumbbell Press|ضغط صدر عالي بالدمبل|انكلاين دمبل|chest|front_delts,triceps|push|dumbbell|reps_weight|beginner|
dumbbell_fly|Dumbbell Fly|تفتيح صدر بالدمبل|فلاي دمبل,تفتيح|chest|front_delts|push|dumbbell|reps_weight|beginner|
incline_dumbbell_fly|Incline Dumbbell Fly|تفتيح صدر عالي بالدمبل|فلاي عالي|chest|front_delts|push|dumbbell|reps_weight|intermediate|
machine_chest_press|Machine Chest Press|ضغط صدر على الجهاز|تشست برس,جهاز صدر|chest|front_delts,triceps|push|machine|reps_weight|beginner|
pec_deck|Pec Deck Fly|تفتيح صدر على الجهاز|بيك دك,بتر فلاي|chest|front_delts|push|machine|reps_weight|beginner|
cable_crossover|Cable Crossover|كروس أوفر بالكابل|كروس,كابل فلاي|chest|front_delts|push|cable|reps_weight|intermediate|
low_to_high_cable_fly|Low-to-High Cable Fly|تفتيح كابل من تحت لفوق|كروس من تحت|chest|front_delts|push|cable|reps_weight|intermediate|
smith_incline_press|Smith Machine Incline Press|ضغط صدر عالي على السميث|انكلاين سميث|chest|front_delts,triceps|push|smith|reps_weight|beginner|
push_up|Push-Up|ضغط|بوش أب,ضغط أرضي|chest|triceps,front_delts,abs|push|bodyweight|reps|beginner|
incline_push_up|Incline Push-Up|ضغط مائل|ضغط على بنش|chest|triceps,front_delts|push|bodyweight|reps|beginner|
chest_dip|Chest Dip|متوازي صدر|ديبس صدر,متوازي|chest|triceps,front_delts|push|bodyweight|reps|intermediate|
pullover_dumbbell|Dumbbell Pullover|بول أوفر بالدمبل|بلوفر|chest|lats,triceps|pull|dumbbell|reps_weight|intermediate|
pull_up|Pull-Up|عقلة|بول أب,عقلة واسعة|lats|biceps,upper_back|pull|bodyweight|reps|intermediate|
chin_up|Chin-Up|عقلة قبضة عكسية|تشن أب|lats|biceps|pull|bodyweight|reps|intermediate|
assisted_pull_up|Assisted Pull-Up Machine|عقلة مساعدة على الجهاز|جهاز عقلة|lats|biceps,upper_back|pull|machine|reps_weight|beginner|
lat_pulldown|Lat Pulldown|سحب عالي أمامي|لات بول داون,سحب واسع|lats|biceps,upper_back|pull|cable|reps_weight|beginner|
close_grip_pulldown|Close-Grip Lat Pulldown|سحب عالي قبضة ضيقة|سحب ضيق,في بار|lats|biceps|pull|cable|reps_weight|beginner|
straight_arm_pulldown|Straight-Arm Pulldown|سحب بذراع مفرود|ستريت آرم|lats|triceps|pull|cable|reps_weight|intermediate|
seated_cable_row|Seated Cable Row|سحب أرضي بالكابل|سيتد رو,سحب أرضي|upper_back|lats,biceps,rear_delts|pull|cable|reps_weight|beginner|
barbell_row|Barbell Bent-Over Row|تجديف بالبار|بنت أوفر رو,سحب بار|upper_back|lats,biceps,lower_back|pull|barbell|reps_weight|intermediate|
pendlay_row|Pendlay Row|تجديف بندلاي|بندلاي رو|upper_back|lats,lower_back|pull|barbell|reps_weight|advanced|
one_arm_dumbbell_row|One-Arm Dumbbell Row|تجديف بالدمبل بيد واحدة|ون آرم رو,منشار|lats|upper_back,biceps|pull|dumbbell|reps_weight|beginner|u
t_bar_row|T-Bar Row|تجديف تي بار|تي بار|upper_back|lats,biceps|pull|barbell|reps_weight|intermediate|
chest_supported_row|Chest-Supported Machine Row|تجديف على الجهاز بسند للصدر|جهاز رو|upper_back|lats,rear_delts|pull|machine|reps_weight|beginner|
inverted_row|Inverted Row|تجديف بوزن الجسم|عقلة أفقية|upper_back|biceps,rear_delts|pull|bodyweight|reps|beginner|
face_pull|Face Pull|سحب للوجه بالكابل|فيس بول|rear_delts|upper_back,traps|pull|cable|reps_weight|beginner|
reverse_pec_deck|Reverse Pec Deck|خلفي كتف على الجهاز|ريفرس فلاي جهاز|rear_delts|upper_back|pull|machine|reps_weight|beginner|
bent_over_rear_delt_fly|Bent-Over Rear Delt Fly|رفرفة خلفي بالدمبل|خلفي دمبل|rear_delts|upper_back|pull|dumbbell|reps_weight|beginner|
barbell_shrug|Barbell Shrug|ترابيس بالبار|شراج بار|traps||pull|barbell|reps_weight|beginner|
dumbbell_shrug|Dumbbell Shrug|ترابيس بالدمبل|شراج دمبل|traps||pull|dumbbell|reps_weight|beginner|
deadlift|Conventional Deadlift|رفعة ميتة|ديدليفت|hamstrings|glutes,lower_back,traps,forearms|hinge|barbell|reps_weight|intermediate|
sumo_deadlift|Sumo Deadlift|رفعة ميتة سومو|سومو ديدليفت|glutes|hamstrings,adductors,lower_back|hinge|barbell|reps_weight|intermediate|
romanian_deadlift|Romanian Deadlift|رفعة ميتة روماني|آر دي إل,روماني|hamstrings|glutes,lower_back|hinge|barbell|reps_weight|intermediate|
dumbbell_romanian_deadlift|Dumbbell Romanian Deadlift|رفعة روماني بالدمبل|روماني دمبل|hamstrings|glutes,lower_back|hinge|dumbbell|reps_weight|beginner|
trap_bar_deadlift|Trap Bar Deadlift|رفعة ميتة بالبار السداسي|هيكس بار|quads|glutes,hamstrings,traps|hinge|trap_bar|reps_weight|beginner|
rack_pull|Rack Pull|رفعة من الرك|راك بول|lower_back|glutes,traps,hamstrings|hinge|barbell|reps_weight|advanced|
back_extension|Back Extension|ظهر سفلي على الجهاز|هايبر,باك اكستنشن|lower_back|glutes,hamstrings|hinge|bodyweight|reps|beginner|
good_morning|Good Morning|جود مورنينج|جود مورننج|hamstrings|lower_back,glutes|hinge|barbell|reps_weight|advanced|
kettlebell_swing|Kettlebell Swing|مرجحة الكيتل بل|كيتل بل سوينج|glutes|hamstrings,lower_back|hinge|kettlebell|reps_weight|intermediate|
hip_thrust|Barbell Hip Thrust|دفع الحوض بالبار|هيب ثرست|glutes|hamstrings|hinge|barbell|reps_weight|beginner|
glute_bridge|Glute Bridge|كوبري الأرداف|جلوت بريدج|glutes|hamstrings|hinge|bodyweight|reps|beginner|
machine_hip_thrust|Machine Hip Thrust|دفع الحوض على الجهاز|جهاز هيب ثرست|glutes|hamstrings|hinge|machine|reps_weight|beginner|
cable_pull_through|Cable Pull-Through|سحب كابل بين الرجلين|بول ثرو|glutes|hamstrings|hinge|cable|reps_weight|intermediate|
back_squat|Barbell Back Squat|سكوات بالبار|سكوات خلفي,قرفصاء|quads|glutes,adductors,lower_back|squat|barbell|reps_weight|intermediate|
front_squat|Front Squat|سكوات أمامي|فرونت سكوات|quads|glutes,abs|squat|barbell|reps_weight|advanced|
goblet_squat|Goblet Squat|سكوات جوبلت|جوبلت|quads|glutes|squat|dumbbell|reps_weight|beginner|
smith_squat|Smith Machine Squat|سكوات على السميث|سميث سكوات|quads|glutes|squat|smith|reps_weight|beginner|
hack_squat|Hack Squat|هاك سكوات|جهاز هاك|quads|glutes|squat|machine|reps_weight|beginner|
leg_press|Leg Press|دفع الرجلين|ليج برس,مكبس|quads|glutes,hamstrings|squat|machine|reps_weight|beginner|
pendulum_squat|Pendulum Squat|بندولم سكوات|بندولم|quads|glutes|squat|machine|reps_weight|intermediate|
bodyweight_squat|Bodyweight Squat|سكوات بوزن الجسم|سكوات حر|quads|glutes|squat|bodyweight|reps|beginner|
box_squat|Box Squat|سكوات على صندوق|بوكس سكوات|quads|glutes,hamstrings|squat|barbell|reps_weight|intermediate|
sissy_squat|Sissy Squat|سيسي سكوات|سيسي|quads||squat|bodyweight|reps|advanced|
leg_extension|Leg Extension|رفرفة أمامي|ليج اكستنشن,أمامي جهاز|quads||squat|machine|reps_weight|beginner|
walking_lunge|Walking Lunge|طعن متحرك|لانجز ماشي|quads|glutes,hamstrings|lunge|dumbbell|reps_weight|beginner|u
reverse_lunge|Reverse Lunge|طعن خلفي|ريفرس لانج|glutes|quads,hamstrings|lunge|dumbbell|reps_weight|beginner|u
bulgarian_split_squat|Bulgarian Split Squat|سكوات بلغاري|بلغاري|quads|glutes|lunge|dumbbell|reps_weight|intermediate|u
step_up|Dumbbell Step-Up|صعود على بنش بالدمبل|ستيب أب|quads|glutes|lunge|dumbbell|reps_weight|beginner|u
smith_lunge|Smith Machine Split Squat|طعن على السميث|لانج سميث|quads|glutes|lunge|smith|reps_weight|beginner|u
lying_leg_curl|Lying Leg Curl|رفرفة خلفي نايم|ليج كيرل,خلفي جهاز|hamstrings|calves|hinge|machine|reps_weight|beginner|
seated_leg_curl|Seated Leg Curl|رفرفة خلفي جالس|خلفي جالس|hamstrings||hinge|machine|reps_weight|beginner|
nordic_curl|Nordic Hamstring Curl|نورديك كيرل|نورديك|hamstrings||hinge|bodyweight|reps|advanced|
hip_adduction_machine|Hip Adduction Machine|ضم الرجلين على الجهاز|جهاز ضم,أداكتور|adductors||squat|machine|reps_weight|beginner|
hip_abduction_machine|Hip Abduction Machine|فتح الرجلين على الجهاز|جهاز فتح,أبداكتور|abductors|glutes|squat|machine|reps_weight|beginner|
cable_kickback|Cable Glute Kickback|ركلة خلفية بالكابل|كيك باك كابل|glutes|hamstrings|hinge|cable|reps_weight|beginner|u
standing_calf_raise|Standing Calf Raise|سمانة واقف|كالف واقف|calves||squat|machine|reps_weight|beginner|
seated_calf_raise|Seated Calf Raise|سمانة جالس|كالف جالس|calves||squat|machine|reps_weight|beginner|
leg_press_calf_raise|Calf Press on Leg Press|سمانة على الليج برس|سمانة مكبس|calves||squat|machine|reps_weight|beginner|
overhead_press|Barbell Overhead Press|ضغط كتف بالبار واقف|ميليتري برس,أوفرهيد|front_delts|side_delts,triceps,abs|push|barbell|reps_weight|intermediate|
seated_dumbbell_press|Seated Dumbbell Shoulder Press|ضغط كتف بالدمبل جالس|شولدر برس دمبل|front_delts|side_delts,triceps|push|dumbbell|reps_weight|beginner|
arnold_press|Arnold Press|ضغط أرنولد|أرنولد|front_delts|side_delts,triceps|push|dumbbell|reps_weight|intermediate|
machine_shoulder_press|Machine Shoulder Press|ضغط كتف على الجهاز|جهاز كتف|front_delts|side_delts,triceps|push|machine|reps_weight|beginner|
smith_shoulder_press|Smith Machine Shoulder Press|ضغط كتف على السميث|كتف سميث|front_delts|side_delts,triceps|push|smith|reps_weight|beginner|
lateral_raise|Dumbbell Lateral Raise|رفرفة جانبي بالدمبل|جانبي دمبل,لاترال|side_delts|traps|push|dumbbell|reps_weight|beginner|
cable_lateral_raise|Cable Lateral Raise|رفرفة جانبي بالكابل|جانبي كابل|side_delts||push|cable|reps_weight|intermediate|u
machine_lateral_raise|Machine Lateral Raise|رفرفة جانبي على الجهاز|جهاز جانبي|side_delts||push|machine|reps_weight|beginner|
front_raise|Dumbbell Front Raise|رفرفة أمامي بالدمبل|أمامي كتف|front_delts||push|dumbbell|reps_weight|beginner|
upright_row|Upright Row|سحب عمودي|أبرايت رو,سحب للدقن|side_delts|traps|pull|ez_bar|reps_weight|intermediate|
landmine_press|Landmine Press|ضغط لاندماين|لاندماين|front_delts|chest,triceps|push|barbell|reps_weight|intermediate|u
barbell_curl|Barbell Curl|بايسبس بالبار|كيرل بار|biceps|forearms|pull|barbell|reps_weight|beginner|
ez_bar_curl|EZ-Bar Curl|بايسبس بالبار المعرج|زجزاج,إي زد|biceps|forearms|pull|ez_bar|reps_weight|beginner|
dumbbell_curl|Dumbbell Curl|بايسبس بالدمبل|كيرل دمبل|biceps|forearms|pull|dumbbell|reps_weight|beginner|
hammer_curl|Hammer Curl|هامر بالدمبل|هامر|biceps|forearms|pull|dumbbell|reps_weight|beginner|
incline_dumbbell_curl|Incline Dumbbell Curl|بايسبس على بنش مائل|انكلاين كيرل|biceps||pull|dumbbell|reps_weight|intermediate|
preacher_curl|Preacher Curl|بايسبس على كرسي الواعظ|بريتشر,لاري|biceps||pull|ez_bar|reps_weight|beginner|
concentration_curl|Concentration Curl|بايسبس تركيز|كونسنتريشن|biceps||pull|dumbbell|reps_weight|beginner|u
cable_curl|Cable Curl|بايسبس بالكابل|كيرل كابل|biceps|forearms|pull|cable|reps_weight|beginner|
machine_preacher_curl|Machine Preacher Curl|بايسبس على الجهاز|جهاز بايسبس|biceps||pull|machine|reps_weight|beginner|
triceps_pushdown|Cable Triceps Pushdown|ترايسبس بالكابل|بوش داون,ترايسبس حبل|triceps||push|cable|reps_weight|beginner|
overhead_cable_extension|Overhead Cable Triceps Extension|ترايسبس خلف الرأس بالكابل|أوفرهيد كابل|triceps||push|cable|reps_weight|intermediate|
skull_crusher|Skull Crusher|ترايسبس نايم بالبار|سكل كراشر,فرنساوي|triceps||push|ez_bar|reps_weight|intermediate|
overhead_dumbbell_extension|Overhead Dumbbell Extension|ترايسبس خلف الرأس بالدمبل|فرنساوي دمبل|triceps||push|dumbbell|reps_weight|beginner|
close_grip_bench_press|Close-Grip Bench Press|ضغط بقبضة ضيقة|بنش ضيق|triceps|chest,front_delts|push|barbell|reps_weight|intermediate|
triceps_dip|Triceps Dip|متوازي ترايسبس|ديبس ترايسبس|triceps|chest,front_delts|push|bodyweight|reps|intermediate|
bench_dip|Bench Dip|ترايسبس على البنش|ديبس بنش|triceps|front_delts|push|bodyweight|reps|beginner|
dumbbell_kickback|Dumbbell Triceps Kickback|ترايسبس كيك باك بالدمبل|كيك باك|triceps||push|dumbbell|reps_weight|beginner|u
machine_triceps_dip|Machine Triceps Dip|ترايسبس على الجهاز|جهاز ترايسبس|triceps|chest|push|machine|reps_weight|beginner|
wrist_curl|Barbell Wrist Curl|سواعد بالبار|ريست كيرل|forearms||pull|barbell|reps_weight|beginner|
reverse_curl|Reverse Barbell Curl|بايسبس قبضة عكسية|ريفرس كيرل|forearms|biceps|pull|barbell|reps_weight|beginner|
farmers_walk|Farmer's Walk|مشية المزارع|فارمرز ووك|forearms|traps,abs|carry|dumbbell|distance_time|beginner|
suitcase_carry|Suitcase Carry|حمل الشنطة|سوتكيس كاري|obliques|forearms,traps|carry|dumbbell|distance_time|intermediate|u
plank|Plank|بلانك|ثبات|abs|obliques,lower_back|core|bodyweight|time|beginner|
side_plank|Side Plank|بلانك جانبي|ثبات جانبي|obliques|abs|core|bodyweight|time|beginner|u
crunch|Crunch|كرانش|بطن|abs||core|bodyweight|reps|beginner|
bicycle_crunch|Bicycle Crunch|كرانش عجلة|بايسكل|obliques|abs|core|bodyweight|reps|beginner|
cable_crunch|Cable Crunch|كرانش بالكابل|بطن كابل|abs||core|cable|reps_weight|intermediate|
machine_crunch|Machine Crunch|بطن على الجهاز|جهاز بطن|abs||core|machine|reps_weight|beginner|
hanging_leg_raise|Hanging Leg Raise|رفع الرجلين متعلق|ليج ريز معلق|abs|obliques|core|bodyweight|reps|intermediate|
captains_chair_knee_raise|Captain's Chair Knee Raise|رفع الركب على الجهاز|كابتن تشير|abs||core|bodyweight|reps|beginner|
lying_leg_raise|Lying Leg Raise|رفع الرجلين نايم|بطن سفلي|abs||core|bodyweight|reps|beginner|
russian_twist|Russian Twist|التفاف روسي|رشن تويست|obliques|abs|core|bodyweight|reps|beginner|
ab_wheel_rollout|Ab Wheel Rollout|عجلة البطن|رول أوت|abs|lats|core|other|reps|intermediate|
dead_bug|Dead Bug|ديد بج|الحشرة الميتة|abs||core|bodyweight|reps|beginner|
pallof_press|Pallof Press|ضغط بالوف|بالوف|obliques|abs|core|cable|reps_weight|intermediate|u
mountain_climber|Mountain Climber|متسلق الجبل|ماونتن كلايمبر|abs|quads,front_delts|cardio|bodyweight|time|beginner|
cable_woodchop|Cable Woodchop|قطع الخشب بالكابل|وود تشوب|obliques|abs|core|cable|reps_weight|intermediate|u
superman|Superman Hold|سوبرمان|سوبر مان|lower_back|glutes|core|bodyweight|time|beginner|
burpee|Burpee|بيربي|بيربيز|full_body|chest,quads|full_body|bodyweight|reps|intermediate|
jumping_jacks|Jumping Jacks|قفز فتح وضم|جامبنج جاكس|cardio|calves|cardio|bodyweight|time|beginner|
box_jump|Box Jump|قفز على صندوق|بوكس جامب|quads|glutes,calves|squat|bodyweight|reps|intermediate|
jump_squat|Jump Squat|سكوات بالقفز|جامب سكوات|quads|glutes,calves|squat|bodyweight|reps|intermediate|
thruster|Dumbbell Thruster|ثرستر بالدمبل|ثرستر|full_body|quads,front_delts|full_body|dumbbell|reps_weight|intermediate|
clean_and_press|Clean and Press|كلين آند برس|كلين وبرس|full_body|traps,front_delts,quads|full_body|barbell|reps_weight|advanced|
power_clean|Power Clean|باور كلين|كلين|full_body|traps,hamstrings,glutes|hinge|barbell|reps_weight|advanced|
kettlebell_goblet_squat|Kettlebell Goblet Squat|سكوات جوبلت بالكيتل بل|جوبلت كيتل|quads|glutes|squat|kettlebell|reps_weight|beginner|
kettlebell_turkish_get_up|Turkish Get-Up|التركي|تركش جت أب|full_body|front_delts,abs|full_body|kettlebell|reps_weight|advanced|u
battle_ropes|Battle Ropes|حبال المعركة|باتل روب|cardio|front_delts,forearms|cardio|other|time|beginner|
sled_push|Sled Push|دفع الزلاجة|سليد|quads|glutes,calves|carry|other|distance_time|intermediate|
medicine_ball_slam|Medicine Ball Slam|ضرب الكرة الطبية|بول سلام|full_body|abs,lats|full_body|medicine_ball|reps_weight|beginner|
trx_row|TRX Row|تجديف TRX|تي آر إكس رو|upper_back|biceps,rear_delts|pull|trx|reps|beginner|
band_pull_apart|Band Pull-Apart|فتح الأستك|باند بول أبارت|rear_delts|upper_back|pull|band|reps|beginner|
band_external_rotation|Band External Rotation|دوران خارجي بالأستك|روتيتور كاف|rear_delts||mobility|band|reps|beginner|u
treadmill_walk|Treadmill Walk|مشي على المشاية|مشاية,تريدميل|cardio|calves|cardio|cardio_machine|distance_time|beginner|
treadmill_run|Treadmill Run|جري على المشاية|جري تريدميل|cardio|quads,calves|cardio|cardio_machine|distance_time|beginner|
incline_treadmill_walk|Incline Treadmill Walk|مشي على المشاية بميل|مشي مائل|cardio|glutes,calves|cardio|cardio_machine|distance_time|beginner|
stationary_bike|Stationary Bike|عجلة ثابتة|بسكلتة,عجلة|cardio|quads|cardio|cardio_machine|distance_time|beginner|
spin_bike|Spin Bike Intervals|سبينج|سبين|cardio|quads,glutes|cardio|cardio_machine|time|intermediate|
elliptical|Elliptical Trainer|الأوبتكال|إليبتكال|cardio|quads,glutes|cardio|cardio_machine|distance_time|beginner|
rowing_machine|Rowing Machine|جهاز التجديف|روينج|cardio|upper_back,quads|cardio|cardio_machine|distance_time|beginner|
stair_climber|Stair Climber|جهاز السلم|ستير ماستر,سلم|cardio|glutes,quads|cardio|cardio_machine|time|beginner|
jump_rope|Jump Rope|نط الحبل|حبل|cardio|calves|cardio|other|time|beginner|
air_bike|Air Bike|عجلة هوائية|إير بايك|cardio|quads,front_delts|cardio|cardio_machine|time|intermediate|
hip_flexor_stretch|Kneeling Hip Flexor Stretch|إطالة عضلات الحوض الأمامية|استرتش حوض|quads|glutes|mobility|bodyweight|time|beginner|u
hamstring_stretch|Standing Hamstring Stretch|إطالة الخلفية|استرتش خلفي|hamstrings||mobility|bodyweight|time|beginner|
cat_cow|Cat-Cow|القطة والبقرة|كات كاو|lower_back|abs|mobility|bodyweight|reps|beginner|
foam_roll_quads|Foam Roll Quads|فوم رولر للأمامي|فوم رولر|quads||mobility|other|time|beginner|
"""


def curated_rows():
    out = []
    for line in ROWS.strip().splitlines():
        parts = line.split("|")
        assert len(parts) == 11, line
        slug, en, ar, aliases, primary, secondary, movement, equipment, tracking, level, uni = parts
        out.append({
            "slug": slug,
            "name": {"en": en, "ar": ar},
            "aliases": {"en": [], "ar": [a for a in aliases.split(",") if a]},
            "primaryMuscle": primary,
            "secondaryMuscles": [m for m in secondary.split(",") if m],
            "movement": movement,
            "equipmentType": equipment,
            "trackingType": tracking,
            "level": level,
            "unilateral": uni == "u",
        })
    return out
