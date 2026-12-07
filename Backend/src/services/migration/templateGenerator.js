const TABLE_TEMPLATES = {
    locations: {
        sheetName: "Locations",
        headers: [
            "Location Name (Required)",
            "Location ID (Optional)",
            "Google Maps Link (Optional)",
            "Open Gym Drop-in Price (Optional)",
        ],
        columnSpecs: [
            ["Location Name (Required)", "REQUIRED", "Text (e.g. Maadi Branch)", "Unique branch name used to link Staff, Products, Members, Packages, and Contracts."],
            ["Location ID (Optional)", "Optional", "Code (e.g. LOC-001)", "Custom branch code. Auto-generated (LOC-001, LOC-002...) if left blank."],
            ["Google Maps Link (Optional)", "Optional", "URL", "Google Maps link for this branch."],
            ["Open Gym Drop-in Price (Optional)", "Optional", "Number >= 0", "Branch-specific day-use drop-in price (uses tenant default if blank)."],
        ],
        sampleRows: [
            ["Maadi Branch", "LOC-001", "https://maps.google.com/?q=Maadi", 200],
            ["Zamalek Branch", "LOC-002", "https://maps.google.com/?q=Zamalek", 250],
        ],
    },
    staff: {
        sheetName: "Staff",
        headers: [
            "Name (Required)",
            "Email (Required)",
            "Role (Optional)",
            "Phone (Optional)",
            "Branch (Optional)",
        ],
        columnSpecs: [
            ["Name (Required)", "REQUIRED", "Full name", "Staff display name; used to match Assigned Sales / Assigned Coach in Members & Contracts."],
            ["Email (Required)", "REQUIRED", "Valid email address", "Unique login & password-setup invite email."],
            ["Role (Optional)", "Optional", "Owner | General Manager | Sales Manager | Sales | Head Coach | Coach | Receptionist | Accountant | Retail", "Defaults to Sales if omitted."],
            ["Phone (Optional)", "Optional", "Mobile number", "Staff contact number."],
            ["Branch (Optional)", "Optional", "Location Name", "Scopes branch-restricted roles (Sales, Coach, Receptionist, Retail) to this location."],
        ],
        sampleRows: [
            ["Sara Ahmed", "sara@gym-example.com", "Sales", "01001234567", "Maadi Branch"],
            ["Mona Adel", "mona@gym-example.com", "Sales Manager", "01002223344", "Zamalek Branch"],
            ["Coach Karim", "karim@gym-example.com", "Coach", "01005556677", "Maadi Branch"],
            ["Coach Tarek", "tarek@gym-example.com", "Head Coach", "01008889900", "Zamalek Branch"],
            ["Nourhan Ali", "nourhan@gym-example.com", "Receptionist", "01011112233", "Maadi Branch"],
        ],
    },
    packages: {
        sheetName: "Packages",
        headers: [
            "Package Name (Required)",
            "Duration (Required)",
            "Price (Required)",
            "Activity Type (Optional)",
            "Access Type (Optional)",
            "Sessions (Optional)",
            "Branch (Optional)",
            "Freeze Days (Optional)",
            "Invitations (Optional)",
            "Renewal Discount % (Optional)",
            "Free PT Sessions (Optional)",
            "Shared (Optional)",
            "Shared Count (Optional)",
            "Promotions (Optional)",
            "Description (Optional)",
        ],
        columnSpecs: [
            ["Package Name (Required)", "REQUIRED", "Text (e.g. 3 Months VIP)", "Catalog package title; matched by name in Contracts."],
            ["Duration (Required)", "REQUIRED", "N month(s) or 1 year", "e.g. 1 month, 3 months, 6 months, 12 months."],
            ["Price (Required)", "REQUIRED", "Number (e.g. 3200 or 3,200 EGP)", "Standard catalog price."],
            ["Activity Type (Optional)", "Optional", "gym | sessions", "Defaults to gym."],
            ["Access Type (Optional)", "Optional", "unlimited | sessions", "Defaults to unlimited (or sessions if Sessions > 0)."],
            ["Sessions (Optional)", "Optional", "Integer >= 0", "Max check-ins when Access Type is sessions."],
            ["Branch (Optional)", "Optional", "All branches | Branch1 | Branch1, Branch2, Branch6", "Leave blank or 'All branches' for all locations, or comma-separated branch names."],
            ["Freeze Days (Optional)", "Optional", "Integer >= 0", "Freeze period (max freeze days allowed per subscription, default 0)."],
            ["Invitations (Optional)", "Optional", "Integer >= 0", "Guest invitation slots included with the package (default 0)."],
            ["Renewal Discount % (Optional)", "Optional", "0–100 (%)", "Discount % auto-applied on renewal (default 0)."],
            ["Free PT Sessions (Optional)", "Optional", "Integer >= 0", "Complimentary PT sessions credited on assignment (default 0)."],
            ["Shared (Optional)", "Optional", "true | false", "Shared membership with pooled usage budget (default false)."],
            ["Shared Count (Optional)", "Optional", "Integer 2–10", "Total holders including primary when Shared is true (default 2)."],
            ["Promotions (Optional)", "Optional", "type:qty or type:name:qty separated by |", "Gift lines: freeze_days:7 | invitations:2 | pt_sessions:3 | session_credits:5 | product:Whey Protein Shake:1 | package:1 Month Open Gym:1"],
            ["Description (Optional)", "Optional", "Text", "Package description shown in catalog."],
        ],
        sampleRows: [
            ["1 Month Open Gym", "1 month", 1200, "gym", "unlimited", 0, "All branches", 0, 1, 0, 0, "false", 2, "", "Standard monthly open gym access"],
            ["3 Months VIP", "3 months", 3200, "gym", "unlimited", 0, "Maadi Branch, Zamalek Branch", 14, 3, 10, 2, "false", 2, "freeze_days:7 | invitations:2 | pt_sessions:2 | product:Whey Protein Shake:1", "Includes freeze, guest passes & gift shake"],
            ["12 PT Sessions", "2 months", 4000, "gym", "sessions", 12, "Maadi Branch", 7, 0, 5, 0, "false", 2, "pt_sessions:1", "Personal training session pack"],
            ["Couples 3 Months", "3 months", 5500, "gym", "unlimited", 0, "All branches", 14, 4, 10, 0, "true", 2, "", "Shared membership for 2 members"],
        ],
    },
    sessions: {
        sheetName: "Sessions",
        headers: [
            "Session Name (Required)",
            "Category (Optional)",
            "Duration (Optional)",
            "Capacity (Optional)",
            "Drop-in Price (Optional)",
            "Description (Optional)",
        ],
        columnSpecs: [
            ["Session Name (Required)", "REQUIRED", "Text (e.g. HIIT Burn)", "Unique session name."],
            ["Category (Optional)", "Optional", "Text (e.g. Cardio)", "Auto-creates SessionCategory if not found."],
            ["Duration (Optional)", "Optional", "Minutes (default 60)", "Default session duration in minutes."],
            ["Capacity (Optional)", "Optional", "Integer (default 20)", "Default max roster capacity."],
            ["Drop-in Price (Optional)", "Optional", "Number >= 0", "Per-session drop-in price (uses tenant default if blank)."],
            ["Description (Optional)", "Optional", "Text", "Session description."],
        ],
        sampleRows: [
            ["HIIT Burn", "Cardio", 45, 20, 150, "High intensity interval training"],
            ["Power Yoga", "Mobility", 60, 15, 180, "Flexibility and core"],
            ["Boxing Fundamentals", "Combat", 60, 16, "", "Beginner boxing technique"],
        ],
    },
    products: {
        sheetName: "Products",
        headers: [
            "Product Name (Required)",
            "Price (Required)",
            "Branch (Required)",
            "Category (Optional)",
            "SKU (Optional)",
            "Stock (Optional)",
        ],
        columnSpecs: [
            ["Product Name (Required)", "REQUIRED", "Text", "Product display name."],
            ["Price (Required)", "REQUIRED", "Number >= 0", "Unit selling price."],
            ["Branch (Required)", "REQUIRED", "Location Name", "Branch where this product is stocked (falls back to 1st branch if omitted)."],
            ["Category (Optional)", "Optional", "Text (default Imported)", "Auto-creates ProductCategory if not found."],
            ["SKU (Optional)", "Optional", "Text", "Unique SKU / barcode per branch."],
            ["Stock (Optional)", "Optional", "Integer >= 0", "If provided, enables stock tracking with this initial quantity."],
        ],
        sampleRows: [
            ["Whey Protein Shake", 120, "Maadi Branch", "Supplements", "WHEY-01", 50],
            ["Electrolyte Water 500ml", 35, "Maadi Branch", "Drinks", "DRK-01", 120],
            ["Gym Lifting Straps", 350, "Zamalek Branch", "Gear", "GEAR-01", 25],
        ],
    },
    members: {
        sheetName: "Members",
        headers: [
            "Name (Required)",
            "Phone (Required)",
            "Gender (Optional)",
            "Birthdate (Optional)",
            "National ID (Optional)",
            "Source (Optional)",
            "Branch (Optional)",
            "Assigned Sales (Optional)",
            "Assigned Coach (Optional)",
            "Notes (Optional)",
        ],
        columnSpecs: [
            ["Name (Required)", "REQUIRED", "Full name", "Member full name."],
            ["Phone (Required)", "REQUIRED", "Mobile number", "Primary lookup key (links Contracts & prevents duplicates)."],
            ["Gender (Optional)", "Optional", "male | female (or ذكر / أنثى)", "Member gender."],
            ["Birthdate (Optional)", "Optional", "YYYY-MM-DD", "Member date of birth."],
            ["National ID (Optional)", "Optional", "Text / Digits", "National ID or passport number."],
            ["Source (Optional)", "Optional", "Social media | Walk in | Word of mouth | referral | sales call | data entry | others", "Lead acquisition source."],
            ["Branch (Optional)", "Optional", "Location Name", "Primary branch for the member."],
            ["Assigned Sales (Optional)", "Optional", "Staff Name, Email, or Username", "Must match a Sales / Sales Manager in DB or Staff sheet."],
            ["Assigned Coach (Optional)", "Optional", "Coach Name, Email, or Username", "Must match a Coach / Head Coach in DB or Staff sheet."],
            ["Notes (Optional)", "Optional", "Text", "Additional member notes."],
        ],
        sampleRows: [
            ["Omar Hassan", "01012345678", "male", "1994-05-12", "29405120101234", "Walk in", "Maadi Branch", "Sara Ahmed", "Coach Karim", "Morning shift preference"],
            ["Yasmine Mahmoud", "01098765432", "female", "1997-09-20", "29709200105678", "Social media", "Zamalek Branch", "Mona Adel", "Coach Tarek", ""],
            ["Youssef Ibrahim", "01122334455", "male", "1991-02-03", "", "referral", "Maadi Branch", "Sara Ahmed", "Coach Karim", ""],
        ],
    },
    contracts: {
        sheetName: "Contracts",
        headers: [
            "Name (Required)",
            "Phone (Required)",
            "Package Name (Required)",
            "Amount (Optional)",
            "Discount % (Optional)",
            "Start Date (Optional)",
            "End Date (Optional)",
            "Payment Method (Optional)",
            "Branch (Optional)",
            "Assigned Sales (Optional)",
            "Assigned Coach (Optional)",
            "Promotions (Optional)",
            "Notes (Optional)",
        ],
        columnSpecs: [
            ["Name (Required)", "REQUIRED", "Full name", "Member name (must match Members sheet if phone matches)."],
            ["Phone (Required)", "REQUIRED", "Mobile number", "Links contract to existing or newly created Member."],
            ["Package Name (Required)", "REQUIRED", "Package Name or Offer text", "Matches Packages sheet / catalog by name."],
            ["Amount (Optional)", "Optional", "Number >= 0", "Amount paid. Defaults to Package price if omitted."],
            ["Discount % (Optional)", "Optional", "0–100 (%)", "Discount percentage applied to this contract."],
            ["Start Date (Optional)", "Optional", "YYYY-MM-DD", "Contract start date (defaults to today if omitted)."],
            ["End Date (Optional)", "Optional", "YYYY-MM-DD", "If in the past, contract & member status are marked expired automatically."],
            ["Payment Method (Optional)", "Optional", "cash | card | wallet", "Defaults to cash if omitted."],
            ["Branch (Optional)", "Optional", "Location Name", "Branch where contract was sold."],
            ["Assigned Sales (Optional)", "Optional", "Staff Name, Email, or Username", "Sets member.assignedSales & subscription.salesManager."],
            ["Assigned Coach (Optional)", "Optional", "Coach Name, Email, or Username", "Sets member.current_couch & couch_subscription_status."],
            ["Promotions (Optional)", "Optional", "type:qty separated by |", "Extra promotional gifts on this contract (e.g. freeze_days:7 | pt_sessions:2)."],
            ["Notes (Optional)", "Optional", "Text", "Recorded in member activity log."],
        ],
        sampleRows: [
            [
                "Omar Hassan", "01012345678", "3 Months VIP", 3200, 0, "2026-11-01", "2027-02-01",
                "cash", "Maadi Branch", "Sara Ahmed", "Coach Karim", "freeze_days:7", "VIP onboarding",
            ],
            [
                "Yasmine Mahmoud", "01098765432", "12 PT Sessions", 3600, 10, "2026-11-15", "2027-01-15",
                "card", "Zamalek Branch", "Mona Adel", "Coach Tarek", "invitations:2", "10% corporate discount",
            ],
            [
                "Youssef Ibrahim", "01122334455", "1 Month Open Gym", 1200, 0, "2025-01-01", "2025-02-01",
                "wallet", "Maadi Branch", "Sara Ahmed", "Coach Karim", "", "Historical expired contract",
            ],
        ],
    },
    dropins: {
        sheetName: "Drop-ins",
        headers: [
            "Amount (Required)",
            "Branch (Required)",
            "Name (Optional)",
            "Phone (Optional)",
            "Date (Optional)",
            "Payment Method (Optional)",
            "Assigned Sales (Optional)",
            "Notes (Optional)",
        ],
        columnSpecs: [
            ["Amount (Required)", "REQUIRED", "Number >= 0", "Drop-in fee paid."],
            ["Branch (Required)", "REQUIRED", "Location Name", "Branch where drop-in occurred."],
            ["Name (Optional)", "Optional", "Text", "Guest or member name."],
            ["Phone (Optional)", "Optional", "Mobile number", "Links to member if phone is provided."],
            ["Date (Optional)", "Optional", "YYYY-MM-DD", "Visit date (defaults to today)."],
            ["Payment Method (Optional)", "Optional", "cash | card | wallet", "Defaults to cash."],
            ["Assigned Sales (Optional)", "Optional", "Staff Name, Email, or Username", "Sales rep who handled the visit."],
            ["Notes (Optional)", "Optional", "Text", "Visit note."],
        ],
        sampleRows: [
            [200, "Maadi Branch", "Khaled Mostafa", "01234567890", "2026-12-01", "cash", "Sara Ahmed", "Day pass"],
            [250, "Zamalek Branch", "Salma Nabil", "01555667788", "2026-12-02", "card", "Mona Adel", "Weekend pass"],
        ],
    },
    retail_sales: {
        sheetName: "Retail Sales",
        headers: [
            "Items (Required)",
            "Amount (Required)",
            "Branch (Required)",
            "Receipt (Optional)",
            "Date (Optional)",
            "Payment Method (Optional)",
            "Name (Optional)",
        ],
        columnSpecs: [
            ["Items (Required)", "REQUIRED", "Product Name", "Auto-creates product if not already in Products sheet."],
            ["Amount (Required)", "REQUIRED", "Number >= 0", "Total sale amount."],
            ["Branch (Required)", "REQUIRED", "Location Name", "Branch where sale occurred."],
            ["Receipt (Optional)", "Optional", "Text / Number", "Receipt or invoice number (auto-generated if omitted)."],
            ["Date (Optional)", "Optional", "YYYY-MM-DD", "Sale date."],
            ["Payment Method (Optional)", "Optional", "cash | card | wallet", "Defaults to cash."],
            ["Name (Optional)", "Optional", "Member Name", "Optional customer/member name."],
        ],
        sampleRows: [
            ["Whey Protein Shake", 120, "Maadi Branch", "REC-1001", "2026-12-01", "cash", "Omar Hassan"],
            ["Gym Lifting Straps", 350, "Zamalek Branch", "REC-1002", "2026-12-02", "card", "Yasmine Mahmoud"],
        ],
    },
};

function escapeCsvCell(value) {
    const s = value == null ? "" : String(value);
    if (/[",\r\n]/.test(s)) {
        return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
}

function toCsvBuffer(headers, rows) {
    const lines = [headers.map(escapeCsvCell).join(",")];
    for (const row of rows || []) {
        lines.push(row.map(escapeCsvCell).join(","));
    }
    // Prefix UTF-8 BOM so Excel opens Arabic and special characters cleanly
    return Buffer.from(`\uFEFF${lines.join("\r\n")}\r\n`, "utf8");
}

async function buildTemplateWorkbookBuffer(entityType) {
    const spec = TABLE_TEMPLATES[entityType];
    if (!spec) {
        const err = new Error(`Unknown template type: ${entityType}`);
        err.statusCode = 404;
        throw err;
    }

    return {
        buffer: toCsvBuffer(spec.headers, spec.sampleRows),
        fileName: `${entityType}-template.csv`,
    };
}

async function buildMasterGuideWorkbookBuffer() {
    const order = [
        "locations", "staff", "packages", "sessions", "products",
        "members", "contracts", "dropins", "retail_sales",
    ];
    const headers = [
        "Step", "File", "Table", "Column Header", "Requirement",
        "Accepted Format / Values", "Description & Linking",
    ];
    const rows = [
        [
            0,
            "INSTRUCTIONS",
            "All Tables",
            "CSV ONLY",
            "REQUIRED",
            ".csv UTF-8 files only (XLSX/XLS not accepted)",
            "Download each CSV template, DELETE the dummy sample rows, enter your own data, and upload the .csv file on /sales/import.",
        ],
    ];
    for (let i = 0; i < order.length; i += 1) {
        const key = order[i];
        const spec = TABLE_TEMPLATES[key];
        const fileName = `${String(i + 1).padStart(2, "0")}_${key}.csv`;
        for (const col of spec.columnSpecs) {
            rows.push([i + 1, fileName, spec.sheetName, col[0], col[1], col[2], col[3]]);
        }
    }
    return toCsvBuffer(headers, rows);
}

module.exports = {
    TABLE_TEMPLATES,
    buildTemplateWorkbookBuffer,
    buildMasterGuideWorkbookBuffer,
};
