const { NotFoundError, ForbiddenError } = require("../utils/errors");
const { writeAudit } = require("../utils/audit");
const {
    buildXlsxBuffer,
    contentDisposition,
    parseExportPart,
    partFilename,
} = require("../services/export/workbook");
const { getResource, listResources } = require("../services/export/resources");

const OWNER_EXPORT_ROLES = new Set(["Owner", "General Manager"]);

function assertOwnerExport(req) {
    if (!OWNER_EXPORT_ROLES.has(req.user?.role)) {
        throw new ForbiddenError("AUTH_FORBIDDEN", "Only the owner can export Excel files.");
    }
}

async function listExportResources(req, res, next) {
    try {
        assertOwnerExport(req);
        res.json({ resources: listResources() });
    } catch (error) {
        next(error);
    }
}

async function exportResource(req, res, next) {
    try {
        assertOwnerExport(req);

        const key = String(req.params.resource || "").trim().toLowerCase();
        const resource = getResource(key);
        if (!resource) {
            throw new NotFoundError(`Unknown export resource: ${key}`);
        }

        const { part, limit, offset } = parseExportPart(req.query);
        const { rows, total } = await resource.fetchRows(req, { offset, limit });
        const hasMore = offset + rows.length < total;
        const filename = partFilename(resource.filename, part, { total, hasMore });

        const buffer = await buildXlsxBuffer({
            sheetName: resource.sheetName,
            columns: resource.columns,
            rows,
        });

        await writeAudit({
            action: "excel_exported",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "other",
            targetId: key,
            meta: {
                resource: key,
                rows: rows.length,
                total,
                part,
                hasMore,
            },
            req,
        });

        res.set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.set("Content-Disposition", contentDisposition(filename));
        res.set("Cache-Control", "private, no-store");
        res.set("X-Export-Rows", String(rows.length));
        res.set("X-Export-Total", String(total));
        res.set("X-Export-Part", String(part));
        res.set("X-Export-Has-More", hasMore ? "1" : "0");
        res.send(buffer);
    } catch (error) {
        next(error);
    }
}

module.exports = {
    listExportResources,
    exportResource,
    OWNER_EXPORT_ROLES,
};
