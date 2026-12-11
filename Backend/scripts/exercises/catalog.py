"""
Hand-written data for build_library.py: the equipment catalog, which curated exercise matches which
free-exercise-db exercise, Arabic names for popular dataset exercises, and the rules that give each
exercise its piece of equipment. Arabic is drafted and marked needs_review.
"""

# Curated slug -> free-exercise-db id.
#   "Id"   merge: the curated exercise takes the dataset's photos and instructions, and the dataset
#          entry is not imported separately.
#   "~Id"  borrow photos only: the dataset entry is a close variant, so it stays as its own exercise.
#   None   no good match: the exercise has the muscle map but no photos.
FEDB_MATCH = {
    "barbell_bench_press": "Barbell_Bench_Press_-_Medium_Grip",
    "incline_barbell_bench_press": "Barbell_Incline_Bench_Press_-_Medium_Grip",
    "decline_barbell_bench_press": "Decline_Barbell_Bench_Press",
    "dumbbell_bench_press": "Dumbbell_Bench_Press",
    "incline_dumbbell_press": "Incline_Dumbbell_Press",
    "dumbbell_fly": "Dumbbell_Flyes",
    "incline_dumbbell_fly": "Incline_Dumbbell_Flyes",
    "machine_chest_press": "Leverage_Chest_Press",
    "pec_deck": "Butterfly",
    "cable_crossover": "Cable_Crossover",
    "low_to_high_cable_fly": "Low_Cable_Crossover",
    "smith_incline_press": "Smith_Machine_Incline_Bench_Press",
    "push_up": "Pushups",
    "incline_push_up": "Incline_Push-Up",
    "chest_dip": "Dips_-_Chest_Version",
    "pullover_dumbbell": "Bent-Arm_Dumbbell_Pullover",
    "pull_up": "Pullups",
    "chin_up": "Chin-Up",
    "assisted_pull_up": None,
    "lat_pulldown": "Wide-Grip_Lat_Pulldown",
    "close_grip_pulldown": "Close-Grip_Front_Lat_Pulldown",
    "straight_arm_pulldown": "Straight-Arm_Pulldown",
    "seated_cable_row": "Seated_Cable_Rows",
    "barbell_row": "Bent_Over_Barbell_Row",
    "pendlay_row": None,
    "one_arm_dumbbell_row": "One-Arm_Dumbbell_Row",
    "t_bar_row": "T-Bar_Row_with_Handle",
    "chest_supported_row": "Leverage_Iso_Row",
    "inverted_row": "Inverted_Row",
    "face_pull": "Face_Pull",
    "reverse_pec_deck": "Reverse_Machine_Flyes",
    "bent_over_rear_delt_fly": "Seated_Bent-Over_Rear_Delt_Raise",
    "barbell_shrug": "Barbell_Shrug",
    "dumbbell_shrug": "Dumbbell_Shrug",
    "deadlift": "Barbell_Deadlift",
    "sumo_deadlift": "Sumo_Deadlift",
    "romanian_deadlift": "Romanian_Deadlift",
    "dumbbell_romanian_deadlift": "Stiff-Legged_Dumbbell_Deadlift",
    "trap_bar_deadlift": "Trap_Bar_Deadlift",
    "rack_pull": "Rack_Pulls",
    "back_extension": "Hyperextensions_Back_Extensions",
    "good_morning": "Good_Morning",
    "kettlebell_swing": "~One-Arm_Kettlebell_Swings",
    "hip_thrust": "Barbell_Hip_Thrust",
    "glute_bridge": "Butt_Lift_Bridge",
    "machine_hip_thrust": None,
    "cable_pull_through": "Pull_Through",
    "back_squat": "Barbell_Squat",
    "front_squat": "Front_Barbell_Squat",
    "goblet_squat": "Goblet_Squat",
    "smith_squat": "Smith_Machine_Squat",
    "hack_squat": "Hack_Squat",
    "leg_press": "Leg_Press",
    "pendulum_squat": None,
    "bodyweight_squat": "Bodyweight_Squat",
    "box_squat": "Box_Squat",
    "sissy_squat": "Weighted_Sissy_Squat",
    "leg_extension": "Leg_Extensions",
    "walking_lunge": "~Bodyweight_Walking_Lunge",
    "reverse_lunge": "Dumbbell_Rear_Lunge",
    "bulgarian_split_squat": "Split_Squat_with_Dumbbells",
    "step_up": "Dumbbell_Step_Ups",
    "smith_lunge": "Smith_Single-Leg_Split_Squat",
    "lying_leg_curl": "Lying_Leg_Curls",
    "seated_leg_curl": "Seated_Leg_Curl",
    "nordic_curl": "Natural_Glute_Ham_Raise",
    "hip_adduction_machine": "Thigh_Adductor",
    "hip_abduction_machine": "Thigh_Abductor",
    "cable_kickback": "One-Legged_Cable_Kickback",
    "standing_calf_raise": "Standing_Calf_Raises",
    "seated_calf_raise": "Seated_Calf_Raise",
    "leg_press_calf_raise": "Calf_Press_On_The_Leg_Press_Machine",
    "overhead_press": "Standing_Military_Press",
    "seated_dumbbell_press": "Dumbbell_Shoulder_Press",
    "arnold_press": "Arnold_Dumbbell_Press",
    "machine_shoulder_press": "Machine_Shoulder_Military_Press",
    "smith_shoulder_press": "Smith_Machine_Overhead_Shoulder_Press",
    "lateral_raise": "Side_Lateral_Raise",
    "cable_lateral_raise": "~Cable_Seated_Lateral_Raise",
    "machine_lateral_raise": None,
    "front_raise": "Front_Dumbbell_Raise",
    "upright_row": "Upright_Barbell_Row",
    "landmine_press": None,
    "barbell_curl": "Barbell_Curl",
    "ez_bar_curl": "EZ-Bar_Curl",
    "dumbbell_curl": "Dumbbell_Bicep_Curl",
    "hammer_curl": "Hammer_Curls",
    "incline_dumbbell_curl": "Incline_Dumbbell_Curl",
    "preacher_curl": "Preacher_Curl",
    "concentration_curl": "Concentration_Curls",
    "cable_curl": "Standing_Biceps_Cable_Curl",
    "machine_preacher_curl": "Machine_Preacher_Curls",
    "triceps_pushdown": "Triceps_Pushdown",
    "overhead_cable_extension": "Cable_Rope_Overhead_Triceps_Extension",
    "skull_crusher": "EZ-Bar_Skullcrusher",
    "overhead_dumbbell_extension": "Standing_Dumbbell_Triceps_Extension",
    "close_grip_bench_press": "Close-Grip_Barbell_Bench_Press",
    "triceps_dip": "Dips_-_Triceps_Version",
    "bench_dip": "Bench_Dips",
    "dumbbell_kickback": "Tricep_Dumbbell_Kickback",
    "machine_triceps_dip": "Dip_Machine",
    "wrist_curl": "Seated_Palm-Up_Barbell_Wrist_Curl",
    "reverse_curl": "Reverse_Barbell_Curl",
    "farmers_walk": "Farmers_Walk",
    "suitcase_carry": None,
    "plank": "Plank",
    "side_plank": "Side_Bridge",
    "crunch": "Crunches",
    "bicycle_crunch": "Air_Bike",  # the dataset's "Air Bike" is the bicycle crunch, not the cardio machine
    "cable_crunch": "Cable_Crunch",
    "machine_crunch": "Ab_Crunch_Machine",
    "hanging_leg_raise": "Hanging_Leg_Raise",
    "captains_chair_knee_raise": "Knee_Hip_Raise_On_Parallel_Bars",
    "lying_leg_raise": "Flat_Bench_Lying_Leg_Raise",
    "russian_twist": "Russian_Twist",
    "ab_wheel_rollout": "Ab_Roller",
    "dead_bug": "Dead_Bug",
    "pallof_press": "Pallof_Press",
    "mountain_climber": "Mountain_Climbers",
    "cable_woodchop": "Standing_Cable_Wood_Chop",
    "superman": "Superman",
    "burpee": "Burpees",
    "jumping_jacks": "Jumping_Jacks",
    "box_jump": "Front_Box_Jump",
    "jump_squat": "Freehand_Jump_Squat",
    "thruster": None,
    "clean_and_press": "Clean_and_Press",
    "power_clean": "Power_Clean",
    "kettlebell_goblet_squat": None,
    "kettlebell_turkish_get_up": "~Kettlebell_Turkish_Get-Up_Squat_style",
    "battle_ropes": "Battling_Ropes",
    "sled_push": "Sled_Push",
    "medicine_ball_slam": "~One-Arm_Medicine_Ball_Slam",
    "trx_row": "Suspended_Row",
    "band_pull_apart": "Band_Pull_Apart",
    "band_external_rotation": "External_Rotation_with_Band",
    "treadmill_walk": "Walking_Treadmill",
    "treadmill_run": "Running_Treadmill",
    "incline_treadmill_walk": "~Walking_Treadmill",
    "stationary_bike": "Bicycling_Stationary",
    "spin_bike": "~Bicycling_Stationary",
    "elliptical": "Elliptical_Trainer",
    "rowing_machine": "Rowing_Stationary",
    "stair_climber": "Stairmaster",
    "jump_rope": "Rope_Jumping",
    "air_bike": "Fan_Bike",
    "hip_flexor_stretch": "Kneeling_Hip_Flexor",
    "hamstring_stretch": "Hamstring_Stretch",
    "cat_cow": "Cat_Stretch",
    "foam_roll_quads": "Quadriceps-SMR",
}

# Popular dataset exercises that get Arabic names: id -> (Arabic name, Arabic aliases comma-separated).
POPULAR_AR = {
    "Wide-Grip_Barbell_Bench_Press": ("ضغط صدر بالبار قبضة واسعة", "بنش واسع"),
    "Decline_Dumbbell_Bench_Press": ("ضغط صدر سفلي بالدمبل", "ديكلاين دمبل"),
    "Smith_Machine_Bench_Press": ("ضغط صدر مستوي على السميث", "بنش سميث"),
    "Leverage_Incline_Chest_Press": ("ضغط صدر عالي على الجهاز", "انكلاين جهاز"),
    "Leverage_Decline_Chest_Press": ("ضغط صدر سفلي على الجهاز", "ديكلاين جهاز"),
    "Cable_Chest_Press": ("ضغط صدر بالكابل", ""),
    "Incline_Cable_Flye": ("تفتيح صدر عالي بالكابل", "فلاي كابل عالي"),
    "Flat_Bench_Cable_Flyes": ("تفتيح صدر بالكابل على البنش", "فلاي كابل"),
    "Decline_Dumbbell_Flyes": ("تفتيح صدر سفلي بالدمبل", ""),
    "Push-Up_Wide": ("ضغط بقبضة واسعة", "ضغط واسع"),
    "Decline_Push-Up": ("ضغط والرجلين على بنش", "ضغط مقلوب"),
    "Push-Ups_-_Close_Triceps_Position": ("ضغط بقبضة ضيقة", "ضغط ترايسبس,ضغط ماسي"),
    "Hammer_Grip_Incline_DB_Bench_Press": ("ضغط صدر عالي بالدمبل قبضة هامر", ""),
    "Close-Grip_Dumbbell_Press": ("ضغط صدر بالدمبل قبضة ضيقة", ""),
    "Dumbbell_Floor_Press": ("ضغط دمبل على الأرض", "فلور برس"),
    "Straight-Arm_Dumbbell_Pullover": ("بول أوفر بالدمبل بذراع مفرود", "بلوفر مفرود"),
    "V-Bar_Pulldown": ("سحب عالي بمقبض V", "في بار"),
    "Underhand_Cable_Pulldowns": ("سحب عالي بقبضة عكسية", "سحب عكسي"),
    "One_Arm_Lat_Pulldown": ("سحب عالي بيد واحدة", ""),
    "Wide-Grip_Pulldown_Behind_The_Neck": ("سحب عالي خلف الرقبة", "سحب خلفي"),
    "Weighted_Pull_Ups": ("عقلة بأوزان", "عقلة بحزام"),
    "V-Bar_Pullup": ("عقلة بمقبض V", ""),
    "Seated_One-arm_Cable_Pulley_Rows": ("سحب أرضي بيد واحدة", ""),
    "Leverage_High_Row": ("سحب عالي على جهاز الهاي رو", "هاي رو"),
    "Bent_Over_Two-Dumbbell_Row": ("تجديف بالدمبل بالإيدين", "رو دمبل"),
    "Reverse_Grip_Bent-Over_Rows": ("تجديف بالبار قبضة عكسية", "رو عكسي"),
    "Smith_Machine_Bent_Over_Row": ("تجديف على السميث", "رو سميث"),
    "Lying_T-Bar_Row": ("تجديف تي بار بسند للصدر", ""),
    "Cable_Rope_Rear-Delt_Rows": ("سحب خلفي كتف بالحبل", ""),
    "Cable_Rear_Delt_Fly": ("رفرفة خلفي كتف بالكابل", "خلفي كابل"),
    "Stiff-Legged_Barbell_Deadlift": ("رفعة ميتة برجل مفرودة بالبار", "ستيف ليج"),
    "Smith_Machine_Stiff-Legged_Deadlift": ("رفعة ميتة برجل مفرودة على السميث", ""),
    "Barbell_Full_Squat": ("سكوات كامل بالبار", "سكوات عميق"),
    "Wide_Stance_Barbell_Squat": ("سكوات بالبار بوقفة واسعة", ""),
    "Dumbbell_Squat": ("سكوات بالدمبل", ""),
    "Plie_Dumbbell_Squat": ("سكوات سومو بالدمبل", "بليه,سومو سكوات"),
    "Narrow_Stance_Leg_Press": ("دفع الرجلين بوقفة ضيقة", "ليج برس ضيق"),
    "Barbell_Lunge": ("طعن بالبار", "لانج بار"),
    "Dumbbell_Lunges": ("طعن بالدمبل", "لانجز دمبل"),
    "Barbell_Walking_Lunge": ("طعن متحرك بالبار", ""),
    "Bodyweight_Walking_Lunge": ("طعن متحرك بوزن الجسم", ""),
    "Barbell_Step_Ups": ("صعود على بنش بالبار", ""),
    "Single-Leg_Leg_Extension": ("رفرفة أمامي برجل واحدة", ""),
    "Standing_Leg_Curl": ("رفرفة خلفي واقف", ""),
    "Glute_Kickback": ("ركلة خلفية للأرداف", "كيك باك"),
    "Barbell_Glute_Bridge": ("كوبري الأرداف بالبار", ""),
    "Single_Leg_Glute_Bridge": ("كوبري الأرداف برجل واحدة", ""),
    "Cable_Hip_Adduction": ("ضم الرجل بالكابل", ""),
    "Standing_Barbell_Calf_Raise": ("سمانة واقف بالبار", ""),
    "Standing_Dumbbell_Calf_Raise": ("سمانة واقف بالدمبل", ""),
    "Smith_Machine_Calf_Raise": ("سمانة على السميث", ""),
    "Donkey_Calf_Raises": ("سمانة دونكي", ""),
    "Barbell_Shoulder_Press": ("ضغط كتف بالبار جالس", ""),
    "Standing_Dumbbell_Press": ("ضغط كتف بالدمبل واقف", ""),
    "Cable_Seated_Lateral_Raise": ("رفرفة جانبي بالكابل جالس", ""),
    "One-Arm_Side_Laterals": ("رفرفة جانبي بيد واحدة", ""),
    "Seated_Side_Lateral_Raise": ("رفرفة جانبي بالدمبل جالس", ""),
    "Front_Plate_Raise": ("رفرفة أمامي بالطارة", ""),
    "Front_Cable_Raise": ("رفرفة أمامي بالكابل", ""),
    "Upright_Cable_Row": ("سحب عمودي بالكابل", ""),
    "Smith_Machine_Upright_Row": ("سحب عمودي على السميث", ""),
    "Reverse_Flyes": ("رفرفة خلفي نايم بالدمبل", ""),
    "Cable_Shrugs": ("ترابيس بالكابل", ""),
    "Smith_Machine_Behind_the_Back_Shrug": ("ترابيس خلف الظهر على السميث", ""),
    "Dumbbell_Alternate_Bicep_Curl": ("بايسبس بالدمبل بالتبادل", "بايسبس تبادل"),
    "Alternate_Hammer_Curl": ("هامر بالتبادل", ""),
    "Cable_Hammer_Curls_-_Rope_Attachment": ("هامر بالكابل والحبل", "هامر حبل"),
    "Cross_Body_Hammer_Curl": ("هامر عرضي", ""),
    "Spider_Curl": ("بايسبس سبايدر", ""),
    "Cable_Preacher_Curl": ("بايسبس لاري بالكابل", ""),
    "Close-Grip_EZ_Bar_Curl": ("بايسبس بالبار المعرج قبضة ضيقة", ""),
    "Wide-Grip_Standing_Barbell_Curl": ("بايسبس بالبار قبضة واسعة", ""),
    "Drag_Curl": ("بايسبس دراج", ""),
    "Zottman_Curl": ("بايسبس زوتمان", ""),
    "High_Cable_Curls": ("بايسبس كابل عالي", "دبل بايسبس كابل"),
    "Machine_Bicep_Curl": ("بايسبس على الجهاز", ""),
    "Triceps_Pushdown_-_Rope_Attachment": ("ترايسبس بالحبل", "بوش داون حبل"),
    "Triceps_Pushdown_-_V-Bar_Attachment": ("ترايسبس بمقبض V", ""),
    "Reverse_Grip_Triceps_Pushdown": ("ترايسبس كابل قبضة عكسية", ""),
    "Cable_One_Arm_Tricep_Extension": ("ترايسبس كابل بيد واحدة", ""),
    "Lying_Dumbbell_Tricep_Extension": ("ترايسبس نايم بالدمبل", ""),
    "Machine_Triceps_Extension": ("ترايسبس اكستنشن على الجهاز", ""),
    "Weighted_Bench_Dip": ("ترايسبس على البنش بأوزان", ""),
    "Standing_Overhead_Barbell_Triceps_Extension": ("ترايسبس خلف الرأس بالبار", ""),
    "Palms-Down_Wrist_Curl_Over_A_Bench": ("سواعد قبضة عكسية", ""),
    "Wrist_Roller": ("لفافة السواعد", ""),
    "Decline_Crunch": ("كرانش على بنش مائل", ""),
    "Oblique_Crunches_-_On_The_Floor": ("كرانش جانبي", "جوانب"),
    "Reverse_Crunch": ("كرانش عكسي", ""),
    "Sit-Up": ("بطن كامل", "سيت أب"),
    "Weighted_Crunches": ("كرانش بأوزان", ""),
    "Flutter_Kicks": ("رفرفة الرجلين", "مقص"),
    "Cross-Body_Crunch": ("كرانش متقاطع", ""),
    "Dumbbell_Side_Bend": ("ميل جانبي بالدمبل", "جوانب دمبل"),
    "Exercise_Ball_Crunch": ("كرانش على الكرة", ""),
    "Leg_Pull-In": ("سحب الركب للبطن", ""),
    "Barbell_Ab_Rollout_-_On_Knees": ("رول أوت بالبار على الركب", ""),
    "Plate_Twist": ("التفاف بالطارة", ""),
    "Jogging_Treadmill": ("هرولة على المشاية", ""),
    "Recumbent_Bike": ("عجلة بظهر", ""),
    "Step_Mill": ("جهاز السلم الدوار", ""),
    "Kettlebell_Thruster": ("ثرستر بالكيتل بل", ""),
    "One-Arm_Kettlebell_Swings": ("مرجحة الكيتل بل بيد واحدة", ""),
    "Muscle_Up": ("مسل أب", ""),
    "Parallel_Bar_Dip": ("متوازي", ""),
    "Handstand_Push-Ups": ("ضغط وقوف على اليدين", ""),
    "Rope_Climb": ("تسلق الحبل", ""),
}

# The equipment catalog: slug | English | Arabic | Arabic aliases | kind | generic equipment type |
# dataset exercise whose first photo shows the equipment (empty when none).
EQUIPMENT = """
no_equipment|Bodyweight (no equipment)|بدون أدوات|وزن الجسم|bodyweight|bodyweight|Pushups
dumbbells|Dumbbells|دمبلز|دمبل|free_weight|dumbbell|Dumbbell_Bicep_Curl
barbell|Olympic Barbell|بار أولمبي|بار|free_weight|barbell|Barbell_Deadlift
ez_bar|EZ Curl Bar|بار معرج|زجزاج,إي زد بار|free_weight|ez_bar|EZ-Bar_Curl
trap_bar|Trap / Hex Bar|بار سداسي|هيكس بار|free_weight|trap_bar|Trap_Bar_Deadlift
kettlebells|Kettlebells|كيتل بل||free_weight|kettlebell|One-Arm_Kettlebell_Swings
weight_plates|Weight Plates|طارات|طارة|free_weight|plate|Front_Plate_Raise
landmine|Landmine|لاندماين||free_weight|barbell|Landmine_180s
flat_bench|Flat Bench|بنش مستوي|بنش|bench_rack|other|Dumbbell_Bench_Press
adjustable_bench|Adjustable Incline Bench|بنش متحرك|بنش مائل,انكلاين بنش|bench_rack|other|Incline_Dumbbell_Press
decline_bench|Decline / Ab Bench|بنش بطن مائل|بنش ديكلاين|bench_rack|other|Decline_Crunch
preacher_bench|Preacher Curl Bench|كرسي لاري|كرسي الواعظ|bench_rack|other|Preacher_Curl
hyperextension_bench|Hyperextension Bench|جهاز الظهر السفلي|هايبر|bench_rack|other|Hyperextensions_Back_Extensions
squat_rack|Squat / Power Rack|رك السكوات|باور راك,رك|bench_rack|barbell|Barbell_Squat
bench_press_station|Bench Press Station|جهاز البنش برس|بنش برس|bench_rack|barbell|Barbell_Bench_Press_-_Medium_Grip
smith_machine|Smith Machine|السميث|جهاز سميث|machine|smith|Smith_Machine_Squat
pull_up_bar|Pull-Up Bar|بار العقلة|عقلة|bodyweight|bodyweight|Pullups
dip_station|Dip / Parallel Bars|المتوازي|متوازي|bodyweight|bodyweight|Dips_-_Triceps_Version
captains_chair|Captain's Chair (Knee Raise Station)|كرسي البطن|كابتن تشير|bodyweight|bodyweight|Knee_Hip_Raise_On_Parallel_Bars
cable_crossover|Cable Crossover Station|جهاز الكروس أوفر|كروس,كابلات|cable|cable|Cable_Crossover
functional_trainer|Single Cable Station|كابل فردي|كابل|cable|cable|Triceps_Pushdown
lat_pulldown_machine|Lat Pulldown Machine|جهاز السحب العالي|لات بول داون|cable|cable|Wide-Grip_Lat_Pulldown
seated_row_machine|Seated Cable Row|جهاز السحب الأرضي|سيتد رو|cable|cable|Seated_Cable_Rows
chest_press_machine|Chest Press Machine|جهاز ضغط الصدر|تشست برس|machine|machine|Leverage_Chest_Press
incline_chest_press_machine|Incline Chest Press Machine|جهاز الصدر العالي|انكلاين جهاز|machine|machine|Leverage_Incline_Chest_Press
pec_deck_machine|Pec Deck / Rear Delt Machine|جهاز البيك دك|بتر فلاي,جهاز التفتيح|machine|machine|Butterfly
shoulder_press_machine|Shoulder Press Machine|جهاز ضغط الكتف|جهاز كتف|machine|machine|Machine_Shoulder_Military_Press
lateral_raise_machine|Lateral Raise Machine|جهاز الجانبي|جهاز رفرفة جانبي|machine|machine|
row_machine|Chest-Supported Row Machine|جهاز التجديف بسند|جهاز رو|machine|machine|Leverage_Iso_Row
high_row_machine|High Row Machine|جهاز الهاي رو|هاي رو|machine|machine|Leverage_High_Row
t_bar_row|T-Bar Row|تي بار||machine|barbell|T-Bar_Row_with_Handle
assisted_pull_up_machine|Assisted Pull-Up / Dip Machine|جهاز العقلة المساعدة|جهاز ديبس|machine|machine|Dip_Machine
biceps_curl_machine|Biceps Curl Machine|جهاز البايسبس||machine|machine|Machine_Bicep_Curl
preacher_curl_machine|Preacher Curl Machine|جهاز اللاري||machine|machine|Machine_Preacher_Curls
triceps_extension_machine|Triceps Extension Machine|جهاز الترايسبس||machine|machine|Machine_Triceps_Extension
ab_crunch_machine|Ab Crunch Machine|جهاز البطن||machine|machine|Ab_Crunch_Machine
leg_press_machine|45° Leg Press|جهاز الليج برس|مكبس|machine|machine|Leg_Press
hack_squat_machine|Hack Squat Machine|جهاز الهاك|هاك سكوات|machine|machine|Hack_Squat
pendulum_squat_machine|Pendulum Squat Machine|جهاز البندولم||machine|machine|
leg_extension_machine|Leg Extension Machine|جهاز الرفرفة الأمامي|جهاز أمامي|machine|machine|Leg_Extensions
lying_leg_curl_machine|Lying Leg Curl Machine|جهاز الخلفي نايم|جهاز خلفي|machine|machine|Lying_Leg_Curls
seated_leg_curl_machine|Seated Leg Curl Machine|جهاز الخلفي جالس||machine|machine|Seated_Leg_Curl
standing_calf_machine|Standing Calf Raise Machine|جهاز السمانة واقف||machine|machine|Standing_Calf_Raises
seated_calf_machine|Seated Calf Raise Machine|جهاز السمانة جالس||machine|machine|Seated_Calf_Raise
hip_adductor_machine|Hip Adductor Machine|جهاز الضم|جهاز ضم|machine|machine|Thigh_Adductor
hip_abductor_machine|Hip Abductor Machine|جهاز الفتح|جهاز فتح|machine|machine|Thigh_Abductor
glute_machine|Hip Thrust / Glute Machine|جهاز الأرداف|جهاز هيب ثرست|machine|machine|
treadmill|Treadmill|المشاية|تريدميل|cardio|cardio_machine|Walking_Treadmill
stationary_bike|Upright Bike|العجلة الثابتة|بسكلتة|cardio|cardio_machine|Bicycling_Stationary
recumbent_bike|Recumbent Bike|العجلة بظهر||cardio|cardio_machine|Recumbent_Bike
spin_bike|Spin Bike|عجلة السبينج|سبين|cardio|cardio_machine|
air_bike|Air / Fan Bike|العجلة الهوائية|إير بايك|cardio|cardio_machine|Fan_Bike
elliptical|Elliptical|الأوبتكال|إليبتكال|cardio|cardio_machine|Elliptical_Trainer
rowing_machine|Rowing Machine|جهاز التجديف|روينج|cardio|cardio_machine|Rowing_Stationary
stair_climber|Stair Climber / Step Mill|جهاز السلم|ستير ماستر|cardio|cardio_machine|Stairmaster
resistance_bands|Resistance Bands|أستك مقاومة|باند|accessory|band|Band_Pull_Apart
trx|TRX / Suspension Trainer|TRX|تي آر إكس|accessory|trx|Suspended_Row
battle_ropes|Battle Ropes|حبال المعركة|باتل روب|accessory|other|Battling_Ropes
sled|Sled / Prowler|الزلاجة|سليد|accessory|other|Sled_Push
plyo_box|Plyo Box|صندوق القفز|بوكس|accessory|other|Front_Box_Jump
ab_wheel|Ab Wheel|عجلة البطن||accessory|other|Ab_Roller
foam_roller|Foam Roller|فوم رولر||accessory|other|Quadriceps-SMR
exercise_ball|Exercise (Swiss) Ball|الكرة السويسري|جيم بول|accessory|other|Exercise_Ball_Crunch
medicine_ball|Medicine Ball|الكرة الطبية|ميديسن بول|accessory|medicine_ball|One-Arm_Medicine_Ball_Slam
jump_rope|Jump Rope|حبل النط|حبل|accessory|other|Rope_Jumping
""".strip()

# Exercise -> equipment slug. The first rule whose pattern matches the lowercased English name (and whose
# dataset equipment matches, when given) wins. Patterns are regular expressions.
EQUIPMENT_RULES = [
    (r"smith", None, "smith_machine"),
    (r"treadmill", None, "treadmill"),
    (r"recumbent", None, "recumbent_bike"),
    (r"bicycling, stationary|stationary bike|upright bike", None, "stationary_bike"),
    (r"spin bike", None, "spin_bike"),
    (r"fan bike|air bike", "machine", "air_bike"),
    (r"elliptical", None, "elliptical"),
    (r"rowing, stationary|rowing machine", None, "rowing_machine"),
    (r"stairmaster|step mill|stair climber", None, "stair_climber"),
    (r"pendulum", None, "pendulum_squat_machine"),
    (r"leg press|calf press", None, "leg_press_machine"),
    (r"hack squat", "machine", "hack_squat_machine"),
    (r"leg extension", None, "leg_extension_machine"),
    (r"lying leg curl", "machine", "lying_leg_curl_machine"),
    (r"seated leg curl", "machine", "seated_leg_curl_machine"),
    (r"standing calf raise", "machine", "standing_calf_machine"),
    (r"seated calf raise", "machine", "seated_calf_machine"),
    (r"adductor|adduction machine", "machine", "hip_adductor_machine"),
    (r"abductor|abduction machine", "machine", "hip_abductor_machine"),
    (r"hip thrust", "machine", "glute_machine"),
    (r"butterfly|pec deck|reverse machine fly|reverse pec deck", None, "pec_deck_machine"),
    (r"incline chest press", "machine", "incline_chest_press_machine"),
    (r"chest press|machine bench press", "machine", "chest_press_machine"),
    (r"shoulder press|military press", "machine", "shoulder_press_machine"),
    (r"lateral raise", "machine", "lateral_raise_machine"),
    (r"iso row|chest-supported", None, "row_machine"),
    (r"high row", "machine", "high_row_machine"),
    (r"dip machine|assisted pull", "machine", "assisted_pull_up_machine"),
    (r"preacher", "machine", "preacher_curl_machine"),
    (r"bicep curl", "machine", "biceps_curl_machine"),
    (r"triceps extension|triceps dip", "machine", "triceps_extension_machine"),
    (r"crunch machine|machine crunch", None, "ab_crunch_machine"),
    (r"t-bar", None, "t_bar_row"),
    (r"landmine", None, "landmine"),
    (r"pulldown|pull-down", "cable", "lat_pulldown_machine"),
    (r"lat pulldown", None, "lat_pulldown_machine"),
    (r"cable rows?\b|pulley rows?|seated cable row", "cable", "seated_row_machine"),
    (r"crossover|cable fly|cable flye", "cable", "cable_crossover"),
    (r"hyperextension|back extension", None, "hyperextension_bench"),
    (r"knee.hip raise on parallel|captain", None, "captains_chair"),
    (r"pull-?ups?|pullups|chin-?up|chins|muscle up|hanging", "body only", "pull_up_bar"),
    (r"pull-?up|chin-?up", None, "pull_up_bar"),
    (r"\bdips?\b|parallel bar dip", "body only", "dip_station"),
    (r"preacher", None, "preacher_bench"),
    (r"sled|prowler", None, "sled"),
    (r"battling ropes|battle ropes", None, "battle_ropes"),
    (r"suspended|trx", None, "trx"),
    (r"box jump", None, "plyo_box"),
    (r"ab roller|ab wheel|rollout", None, "ab_wheel"),
    (r"-smr|foam roll", None, "foam_roller"),
    (r"rope jumping|jump rope", None, "jump_rope"),
    (r"\bplates?\b", None, "weight_plates"),
    (r"bench press|floor press", "barbell", "bench_press_station"),
    (r"squat", "barbell", "squat_rack"),
]

# Dataset generic equipment -> catalog slug, used when no rule matched.
EQUIPMENT_FALLBACK = {
    "dumbbell": "dumbbells",
    "barbell": "barbell",
    "e-z curl bar": "ez_bar",
    "kettlebells": "kettlebells",
    "bands": "resistance_bands",
    "medicine ball": "medicine_ball",
    "exercise ball": "exercise_ball",
    "foam roll": "foam_roller",
    "body only": "no_equipment",
    "cable": "functional_trainer",
}

# Curated generic equipment -> the dataset's word, so the same rules apply to curated exercises.
CURATED_EQUIPMENT_AS_FEDB = {
    "barbell": "barbell", "dumbbell": "dumbbell", "machine": "machine", "cable": "cable", "smith": "machine",
    "kettlebell": "kettlebells", "bodyweight": "body only", "band": "bands", "ez_bar": "e-z curl bar",
    "trap_bar": "barbell", "plate": "other", "medicine_ball": "medicine ball", "trx": "other",
    "cardio_machine": "machine", "other": "other",
}

# Curated exercises whose equipment the rules can't infer from the name.
CURATED_EQUIPMENT_OVERRIDES = {
    "assisted_pull_up": "assisted_pull_up_machine",
    "machine_triceps_dip": "assisted_pull_up_machine",
    "captains_chair_knee_raise": "captains_chair",
    "hanging_leg_raise": "pull_up_bar",
    "trap_bar_deadlift": "trap_bar",
    "plank": "no_equipment",
    "side_plank": "no_equipment",
    "spin_bike": "spin_bike",
    "air_bike": "air_bike",
    "upright_row": "ez_bar",
}
