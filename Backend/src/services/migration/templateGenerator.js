const ExcelJS = require("exceljs");

const TABLE_TEMPLATES = {
    locations: {
        sheetName: "Locations",
        headers: ["Location Name", "Location ID"],
        columnSpecs: [
            ["Location Name", "REQUIRED", "Text (e.g. Maadi Branch)", "Unique branch name used to link Staff, Products, Members, and Contracts."],
            ["Location ID", "Optional", "Code (e.g. LOC-001)", "Custom branch code. Auto-generated (LOC-001, LOC-002...) if left blank."],
        ],
        sampleRows: [
            ["Maadi Branch", "LOC-001"],
            ["Zamalek Branch", "LOC-002"],
        ],
    },
    staff: {
        sheetName: "Staff",
        headers: ["Name", "Email", "Role", "Phone", "Branch"],
        columnSpecs: [
            ["Name", "REQUIRED", "Full name", "Staff display name; used to match Assigned Sales / Assigned Coach in Members & Contracts."],
            ["Email", "REQUIRED", "Valid email address", "Unique login & password-setup invite email."],
            ["Role", "Optional", "Owner | General Manager | Sales Manager | Sales | Head Coach | Coach | Receptionist | Accountant | Retail", "Defaults to Sales if omitted."],
            ["Phone", "Optional", "Mobile number", "Staff contact number."],
            ["Branch", "Optional", "Location Name", "Scopes branch-restricted roles (Sales, Coach, Receptionist, Retail) to this location."],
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
            "Package Name", "Duration", "Price", "Branch", "Freeze Days", "Sessions",
            "Free PT Sessions", "Invitations", "Discount", "Promotions", "Notes",
        ],
        columnSpecs: [
            ["Package Name", "REQUIRED", "Text (e.g. 3 Months VIP)", "Catalog package title; matched by name in Contracts."],
            ["Duration", "REQUIRED", "N month(s) or 1 year", "e.g. 1 month, 3 months, 6 months, 12 months."],
            ["Price", "REQUIRED", "Number (e.g. 3200)", "Standard catalog price."],
            ["Branch", "Optional", "All branches | Branch1 | Branch1, Branch2, Branch6", "Leave blank or 'All branches' for all locations, or list one/multiple branches separated by commas."],
            ["Freeze Days", "Optional", "Integer >= 0", "Max freeze days allowed per subscription (default 0)."],
            ["Sessions", "Optional", "Integer >= 0", "If > 0, creates a session-pack instead of unlimited access."],
            ["Free PT Sessions", "Optional", "Integer >= 0", "Complimentary PT sessions credited on assignment."],
            ["Invitations", "Optional", "Integer >= 0", "Guest invitation slots included with the package."],
            ["Discount", "Optional", "0–100 (%)", "Renewal discount percentage auto-applied on renewal."],
            ["Promotions", "Optional", "type:qty or type:name:qty separated by |", "Promotional additions: freeze_days:7 | invitations:2 | pt_sessions:3 | class_credits:5 | product:Whey Shake:1"],
            ["Notes", "Optional", "Text", "Package description shown in catalog."],
        ],
        sampleRows: [
            ["1 Month Open Gym", "1 month", 1200, "All branches", 0, 0, 0, 1, 0, "", "Standard monthly open gym access"],
            ["3 Months VIP", "3 months", 3200, "Maadi Branch, Zamalek Branch", 14, 0, 2, 3, 10, "freeze_days:7 | invitations:2 | pt_sessions:2", "Includes freeze & guest passes"],
            ["12 PT Sessions", "2 months", 4000, "Maadi Branch", 7, 12, 0, 0, 5, "pt_sessions:1", "Personal training session pack"],
        ],
    },
    classes: {
        sheetName: "Classes",
        headers: ["Class Name", "Category", "Duration", "Capacity"],
        columnSpecs: [
            ["Class Name", "REQUIRED", "Text (e.g. HIIT Burn)", "Unique class name."],
            ["Category", "Optional", "Text (e.g. Cardio)", "Auto-creates ClassCategory if not found."],
            ["Duration", "Optional", "Minutes (default 60)", "Default class duration in minutes."],
            ["Capacity", "Optional", "Integer (default 20)", "Default max roster capacity."],
        ],
        sampleRows: [
            ["HIIT Burn", "Cardio", 45, 20],
            ["Power Yoga", "Mobility", 60, 15],
            ["Boxing Fundamentals", "Combat", 60, 16],
        ],
    },
    products: {
        sheetName: "Products",
        headers: ["Product Name", "Category", "Price", "SKU", "Stock", "Branch"],
        columnSpecs: [
            ["Product Name", "REQUIRED", "Text", "Product display name."],
            ["Category", "Optional", "Text (default Imported)", "Auto-creates ProductCategory if not found."],
            ["Price", "REQUIRED", "Number >= 0", "Unit selling price."],
            ["SKU", "Optional", "Text", "Unique SKU / barcode per branch."],
            ["Stock", "Optional", "Integer >= 0", "If provided, enables stock tracking with this initial quantity."],
            ["Branch", "REQUIRED (or 1st branch fallback)", "Location Name", "Branch where this product is stocked."],
        ],
        sampleRows: [
            ["Whey Protein Shake", "Supplements", 120, "WHEY-01", 50, "Maadi Branch"],
            ["Electrolyte Water 500ml", "Drinks", 35, "DRK-01", 120, "Maadi Branch"],
            ["Gym Lifting Straps", "Gear", 350, "GEAR-01", 25, "Zamalek Branch"],
        ],
    },
    members: {
        sheetName: "Members",
        headers: [
            "Name", "Phone", "Gender", "Birthdate", "National ID", "Source",
            "Branch", "Assigned Sales", "Assigned Coach", "Notes",
        ],
        columnSpecs: [
            ["Name", "REQUIRED", "Full name", "Member full name."],
            ["Phone", "REQUIRED", "Mobile number", "Primary lookup key (links Contracts & prevents duplicates)."],
            ["Gender", "Optional", "male | female (or ذكر / أنثى)", "Member gender."],
            ["Birthdate", "Optional", "YYYY-MM-DD", "Member date of birth."],
            ["National ID", "Optional", "Text / Digits", "National ID or passport number."],
            ["Source", "Optional", "Social media | Walk in | Word of mouth | referral | sales call | data entry | others", "Lead acquisition source."],
            ["Branch", "Optional", "Location Name", "Primary branch for the member."],
            ["Assigned Sales", "Optional (Recommended)", "Staff Name, Email, or Username", "Must match a Sales / Sales Manager in DB or Staff sheet."],
            ["Assigned Coach", "Optional (Recommended)", "Coach Name, Email, or Username", "Must match a Coach / Head Coach in DB or Staff sheet."],
            ["Notes", "Optional", "Text", "Additional member notes."],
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
            "Name", "Phone", "Package Name", "Amount", "Discount", "Start Date", "End Date",
            "Payment Method", "Branch", "Assigned Sales", "Assigned Coach", "Promotions", "Notes",
        ],
        columnSpecs: [
            ["Name", "REQUIRED", "Full name", "Member name (must match Members sheet if phone matches)."],
            ["Phone", "REQUIRED", "Mobile number", "Links contract to existing or newly created Member."],
            ["Package Name", "REQUIRED", "Package Name or Offer text", "Matches Packages sheet / catalog by name."],
            ["Amount", "Optional", "Number >= 0", "Amount paid. Defaults to Package price if omitted."],
            ["Discount", "Optional", "0–100 (%)", "Discount percentage applied to this contract."],
            ["Start Date", "Optional", "YYYY-MM-DD", "Contract start date (defaults to today if omitted)."],
            ["End Date", "Optional", "YYYY-MM-DD", "If in the past, contract & member status are marked expired automatically."],
            ["Payment Method", "Optional", "cash | card | wallet", "Defaults to cash if omitted."],
            ["Branch", "Optional", "Location Name", "Branch where contract was sold."],
            ["Assigned Sales", "Optional (Recommended)", "Staff Name, Email, or Username", "Sets member.assignedSales & subscription.salesManager."],
            ["Assigned Coach", "Optional (Recommended)", "Coach Name, Email, or Username", "Sets member.current_couch & couch_subscription_status."],
            ["Promotions", "Optional", "type:qty separated by |", "Extra promotional gifts on this contract (e.g. freeze_days:7 | pt_sessions:2)."],
            ["Notes", "Optional", "Text", "Recorded in member activity log."],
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
        headers: ["Name", "Phone", "Amount", "Date", "Payment Method", "Branch", "Assigned Sales", "Notes"],
        columnSpecs: [
            ["Name", "Optional", "Text", "Guest or member name."],
            ["Phone", "Optional", "Mobile number", "Links to member if phone is provided."],
            ["Amount", "REQUIRED", "Number >= 0", "Drop-in fee paid."],
            ["Date", "Optional", "YYYY-MM-DD", "Visit date (defaults to today)."],
            ["Payment Method", "Optional", "cash | card | wallet", "Defaults to cash."],
            ["Branch", "REQUIRED", "Location Name", "Branch where drop-in occurred."],
            ["Assigned Sales", "Optional", "Staff Name, Email, or Username", "Sales rep who handled the visit."],
            ["Notes", "Optional", "Text", "Visit note."],
        ],
        sampleRows: [
            ["Khaled Mostafa", "01234567890", 200, "2026-12-01", "cash", "Maadi Branch", "Sara Ahmed", "Day pass"],
            ["Salma Nabil", "01555667788", 250, "2026-12-02", "card", "Zamalek Branch", "Mona Adel", "Weekend pass"],
        ],
    },
    retail_sales: {
        sheetName: "Retail Sales",
        headers: ["Receipt", "Date", "Items", "Amount", "Payment Method", "Branch", "Name"],
        columnSpecs: [
            ["Receipt", "Optional", "Text / Number", "Receipt or invoice number (auto-generated if omitted)."],
            ["Date", "Optional", "YYYY-MM-DD", "Sale date."],
            ["Items", "REQUIRED", "Product Name", "Auto-creates product if not already in Products sheet."],
            ["Amount", "REQUIRED", "Number >= 0", "Total sale amount."],
            ["Payment Method", "Optional", "cash | card | wallet", "Defaults to cash."],
            ["Branch", "REQUIRED", "Location Name", "Branch where sale occurred."],
            ["Name", "Optional", "Member Name", "Optional customer/member name."],
        ],
        sampleRows: [
            ["REC-1001", "2026-12-01", "Whey Protein Shake", 120, "cash", "Maadi Branch", "Omar Hassan"],
            ["REC-1002", "2026-12-02", "Gym Lifting Straps", 350, "card", "Zamalek Branch", "Yasmine Mahmoud"],
        ],
    },
};

function styleHeaderRow(ws) {
    ws.getRow(1).font = { bold: true };
}

function autoFitColumns(ws, headers, rows, minWidth = 14) {
    ws.columns.forEach((col, i) => {
        const headerLen = String(headers[i] || "").length;
        const maxRow = Math.max(0, ...rows.map((r) => String(r[i] ?? "").length));
        col.width = Math.min(60, Math.max(minWidth, headerLen + 4, maxRow + 4));
    });
}

async function buildTemplateWorkbookBuffer(entityType) {
    const spec = TABLE_TEMPLATES[entityType];
    if (!spec) {
        const err = new Error(`Unknown template type: ${entityType}`);
        err.statusCode = 404;
        throw err;
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(spec.sheetName);
    ws.addRow(spec.headers);
    for (const row of spec.sampleRows) {
        ws.addRow(row);
    }
    styleHeaderRow(ws);
    autoFitColumns(ws, spec.headers, spec.sampleRows);

    const buffer = await wb.xlsx.writeBuffer();
    return {
        buffer: Buffer.from(buffer),
        fileName: `${entityType}-template.xlsx`,
    };
}

async function buildMasterGuideWorkbookBuffer() {
    const wb = new ExcelJS.Workbook();
    const overview = wb.addWorksheet("00_Overview");
    const ovHeaders = ["Step", "File", "Table", "Required Columns", "Optional Columns", "Notes"];
    overview.addRow(ovHeaders);

    const order = [
        "locations", "staff", "packages", "classes", "products",
        "members", "contracts", "dropins", "retail_sales",
    ];
    const ovRows = order.map((key, idx) => {
        const spec = TABLE_TEMPLATES[key];
        const reqCols = spec.columnSpecs.filter((c) => c[1].startsWith("REQUIRED")).map((c) => c[0]).join(", ");
        const optCols = spec.columnSpecs.filter((c) => !c[1].startsWith("REQUIRED")).map((c) => c[0]).join(", ");
        return [
            idx + 1,
            `${String(idx + 1).padStart(2, "0")}_${key}.xlsx`,
            spec.sheetName,
            reqCols,
            optCols,
            "Upload in Multi-table setup on /sales/import",
        ];
    });
    for (const r of ovRows) overview.addRow(r);
    styleHeaderRow(overview);
    autoFitColumns(overview, ovHeaders, ovRows, 18);

    for (let i = 0; i < order.length; i += 1) {
        const key = order[i];
        const spec = TABLE_TEMPLATES[key];
        const ws = wb.addWorksheet(`${String(i + 1).padStart(2, "0")}_${spec.sheetName}`);
        const headers = ["Column Header", "Requirement", "Accepted Format / Values", "Description & Linking"];
        ws.addRow(headers);
        for (const row of spec.columnSpecs) {
            ws.addRow(row);
        }
        styleHeaderRow(ws);
        autoFitColumns(ws, headers, spec.columnSpecs, 18);
    }

    const buffer = await wb.xlsx.writeBuffer();
    return Buffer.from(buffer);
}

module.exports = {
    TABLE_TEMPLATES,
    buildTemplateWorkbookBuffer,
    buildMasterGuideWorkbookBuffer,
};
