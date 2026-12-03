const ExcelJS = require("exceljs");

const TABLE_TEMPLATES = {
    locations: {
        sheetName: "Locations",
        headers: ["Location Name", "Location ID"],
        sampleRows: [
            ["Maadi Branch", "LOC-001"],
            ["Zamalek Branch", "LOC-002"],
        ],
    },
    staff: {
        sheetName: "Staff",
        headers: ["Name", "Email", "Role", "Phone", "Branch"],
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
        headers: ["Package Name", "Duration", "Price", "Freeze Days", "Sessions"],
        sampleRows: [
            ["1 Month Open Gym", "1 month", 1200, 0, 0],
            ["3 Months VIP", "3 months", 3200, 14, 0],
            ["12 PT Sessions", "2 months", 4000, 7, 12],
        ],
    },
    classes: {
        sheetName: "Classes",
        headers: ["Class Name", "Category", "Duration", "Capacity"],
        sampleRows: [
            ["HIIT Burn", "Cardio", 45, 20],
            ["Power Yoga", "Mobility", 60, 15],
            ["Boxing Fundamentals", "Combat", 60, 16],
        ],
    },
    products: {
        sheetName: "Products",
        headers: ["Product Name", "Category", "Price", "SKU", "Stock", "Branch"],
        sampleRows: [
            ["Whey Protein Shake", "Supplements", 120, "WHEY-01", 50, "Maadi Branch"],
            ["Electrolyte Water 500ml", "Drinks", 35, "DRK-01", 120, "Maadi Branch"],
            ["Gym Lifting Straps", "Gear", 350, "GEAR-01", 25, "Zamalek Branch"],
        ],
    },
    members: {
        sheetName: "Members",
        headers: ["Name", "Phone", "Gender", "Source", "Branch", "Assigned Sales", "Assigned Coach"],
        sampleRows: [
            ["Omar Hassan", "01012345678", "male", "walk-in", "Maadi Branch", "Sara Ahmed", "Coach Karim"],
            ["Yasmine Mahmoud", "01098765432", "female", "instagram", "Zamalek Branch", "Mona Adel", "Coach Tarek"],
            ["Youssef Ibrahim", "01122334455", "male", "referral", "Maadi Branch", "Sara Ahmed", "Coach Karim"],
        ],
    },
    contracts: {
        sheetName: "Contracts",
        headers: [
            "Name", "Phone", "Package Name", "Amount", "Start Date", "End Date",
            "Payment Method", "Branch", "Assigned Sales", "Assigned Coach",
        ],
        sampleRows: [
            [
                "Omar Hassan", "01012345678", "3 Months VIP", 3200, "2026-11-01", "2027-02-01",
                "cash", "Maadi Branch", "Sara Ahmed", "Coach Karim",
            ],
            [
                "Yasmine Mahmoud", "01098765432", "12 PT Sessions", 4000, "2026-11-15", "2027-01-15",
                "card", "Zamalek Branch", "Mona Adel", "Coach Tarek",
            ],
            [
                "Youssef Ibrahim", "01122334455", "1 Month Open Gym", 1200, "2025-01-01", "2025-02-01",
                "wallet", "Maadi Branch", "Sara Ahmed", "Coach Karim",
            ],
        ],
    },
    dropins: {
        sheetName: "Drop-ins",
        headers: ["Name", "Phone", "Amount", "Date", "Branch", "Assigned Sales"],
        sampleRows: [
            ["Khaled Mostafa", "01234567890", 200, "2026-12-01", "Maadi Branch", "Sara Ahmed"],
            ["Salma Nabil", "01555667788", 250, "2026-12-02", "Zamalek Branch", "Mona Adel"],
        ],
    },
    retail_sales: {
        sheetName: "Retail Sales",
        headers: ["Receipt", "Date", "Items", "Amount", "Payment Method", "Branch", "Member Name"],
        sampleRows: [
            ["REC-1001", "2026-12-01", "Whey Protein Shake", 120, "cash", "Maadi Branch", "Omar Hassan"],
            ["REC-1002", "2026-12-02", "Gym Lifting Straps", 350, "card", "Zamalek Branch", "Yasmine Mahmoud"],
        ],
    },
};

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
    ws.getRow(1).font = { bold: true };
    ws.columns.forEach((col, i) => {
        const headerLen = String(spec.headers[i] || "").length;
        const maxSample = Math.max(
            0,
            ...spec.sampleRows.map((r) => String(r[i] ?? "").length)
        );
        col.width = Math.max(14, headerLen + 4, maxSample + 4);
    });

    const buffer = await wb.xlsx.writeBuffer();
    return {
        buffer: Buffer.from(buffer),
        fileName: `${entityType}-template.xlsx`,
    };
}

module.exports = {
    TABLE_TEMPLATES,
    buildTemplateWorkbookBuffer,
};
