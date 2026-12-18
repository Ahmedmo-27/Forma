const path = require("path");
const { detectMimeFromBuffer, MIME_TO_EXT } = require("../utils/fileMagic");
const { prepareUpload, profileForUpload } = require("../utils/prepareUpload");

let s3Client = null;

function loadS3() {
    const s3 = require("@aws-sdk/client-s3");
    const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
    return { ...s3, getSignedUrl };
}

class StorageService {
    constructor() {
        this.driver = "r2";
    }

    isRemote() {
        return true;
    }

    getDriverName() {
        return this.driver;
    }

    bucketName() {
        return process.env.R2_BUCKET_NAME || "";
    }

    /**
     * R2 rejects the CRC32 headers that AWS SDK v3.729+ sends by default.
     * Checksums are sent only when an operation requires them.
     * The endpoint is the account host; the bucket name is not part of the URL.
     */
    buildClientOptions() {
        const accountId = process.env.R2_ACCOUNT_ID;
        const connectionTimeout = Number(process.env.R2_CONNECTION_TIMEOUT_MS) || 5000;
        const requestTimeout = Number(process.env.R2_REQUEST_TIMEOUT_MS) || 30000;
        let requestHandler;
        try {
            const { NodeHttpHandler } = require("@smithy/node-http-handler");
            requestHandler = new NodeHttpHandler({ connectionTimeout, requestTimeout });
        } catch {
            requestHandler = undefined;
        }
        return {
            region: "auto",
            endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
            credentials: {
                accessKeyId: process.env.R2_ACCESS_KEY_ID || "",
                secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || "",
            },
            requestChecksumCalculation: "WHEN_REQUIRED",
            responseChecksumValidation: "WHEN_REQUIRED",
            ...(requestHandler ? { requestHandler } : {}),
        };
    }

    assertConfigured() {
        const missing = [];
        if (!process.env.R2_ACCOUNT_ID) missing.push("R2_ACCOUNT_ID");
        if (!process.env.R2_BUCKET_NAME) missing.push("R2_BUCKET_NAME");
        if (!process.env.R2_ACCESS_KEY_ID) missing.push("R2_ACCESS_KEY_ID");
        if (!process.env.R2_SECRET_ACCESS_KEY) missing.push("R2_SECRET_ACCESS_KEY");
        if (missing.length) {
            throw new Error(`StorageService: Cloudflare R2 requires ${missing.join(", ")}`);
        }
    }

    getClient() {
        if (!s3Client) {
            const { S3Client } = loadS3();
            s3Client = new S3Client(this.buildClientOptions());
        }
        return s3Client;
    }

    objectKey(tenantId, filename) {
        const safe = path.basename(filename);
        if (!tenantId || safe !== filename || safe.includes("..")) {
            throw new Error("StorageService: invalid object key");
        }
        return `${tenantId}/${safe}`;
    }

    async exists(tenantId, filename) {
        const { HeadObjectCommand } = loadS3();
        try {
            await this.getClient().send(new HeadObjectCommand({
                Bucket: this.bucketName(),
                Key: this.objectKey(tenantId, filename),
            }));
            return true;
        } catch {
            return false;
        }
    }

    async saveFile(tenantId, filename, buffer) {
        const safe = path.basename(filename);
        const { PutObjectCommand } = loadS3();
        const mime = detectMimeFromBuffer(buffer);
        const extensionMatches = Boolean(mime && (MIME_TO_EXT[mime] || []).some((ext) => safe.toLowerCase().endsWith(ext)));
        if (!extensionMatches) {
            const err = new Error("StorageService: file content does not match its name");
            err.statusCode = 400;
            throw err;
        }
        await this.getClient().send(new PutObjectCommand({
            Bucket: this.bucketName(),
            Key: this.objectKey(tenantId, safe),
            Body: buffer,
            ContentType: mime,
        }));
        return `${tenantId}/${safe}`;
    }

    /**
     * Re-checks type, extension, and size, then writes the upload to R2.
     * Images and PDFs have already been reduced to the stored limit when needed.
     */
    async persistUpload(tenantId, file) {
        if (!file) return null;
        if (!Buffer.isBuffer(file.buffer)) {
            const err = new Error("StorageService: upload is missing a file buffer");
            err.statusCode = 500;
            throw err;
        }
        const profile = file.preparedProfile || profileForUpload(file);
        if (!profile) {
            const err = new Error("StorageService: unrecognized upload");
            err.statusCode = 400;
            throw err;
        }
        await prepareUpload(file, profile);
        const filename = path.basename(file.filename || "");
        if (!filename) {
            throw new Error("StorageService: upload is missing a filename");
        }
        await this.saveFile(tenantId, filename, file.buffer);
        return filename;
    }

    async deleteFile(tenantId, filename) {
        if (!filename || !tenantId) return false;
        const safe = path.basename(filename);
        const { DeleteObjectCommand } = loadS3();
        try {
            await this.getClient().send(new DeleteObjectCommand({
                Bucket: this.bucketName(),
                Key: this.objectKey(tenantId, safe),
            }));
            return true;
        } catch {
            return false;
        }
    }

    async readObject(tenantId, filename) {
        const { GetObjectCommand } = loadS3();
        try {
            const out = await this.getClient().send(new GetObjectCommand({
                Bucket: this.bucketName(),
                Key: this.objectKey(tenantId, filename),
            }));
            const buffer = Buffer.from(await out.Body.transformToByteArray());
            return { buffer, contentType: out.ContentType || null };
        } catch (err) {
            const status = err?.$metadata?.httpStatusCode;
            if (err?.name === "NoSuchKey" || err?.name === "NotFound" || status === 404) return null;
            throw err;
        }
    }

    /**
     * Shared platform files that belong to no gym (the exercise library photos), under "platform/".
     * `key` is a path such as "exercise-media/exercises/fedb/barbell_squat/0.webp"; callers check its shape.
     */
    platformKey(key) {
        const clean = String(key || "");
        if (!/^[a-z0-9_\-]+(\/[a-z0-9_\-]+)*\.[a-z0-9]+$/.test(clean) || clean.includes("..")) {
            throw new Error("StorageService: invalid platform key");
        }
        return `platform/${clean}`;
    }

    async readPlatformObject(key) {
        const { GetObjectCommand } = loadS3();
        try {
            const out = await this.getClient().send(new GetObjectCommand({ Bucket: this.bucketName(), Key: this.platformKey(key) }));
            return { buffer: Buffer.from(await out.Body.transformToByteArray()), contentType: out.ContentType || null };
        } catch (err) {
            const status = err?.$metadata?.httpStatusCode;
            if (err?.name === "NoSuchKey" || err?.name === "NotFound" || status === 404) return null;
            throw err;
        }
    }

    async platformObjectExists(key) {
        const { HeadObjectCommand } = loadS3();
        try {
            await this.getClient().send(new HeadObjectCommand({ Bucket: this.bucketName(), Key: this.platformKey(key) }));
            return true;
        } catch (err) {
            const status = err?.$metadata?.httpStatusCode;
            if (err?.name === "NotFound" || err?.name === "NoSuchKey" || status === 404) return false;
            throw err;
        }
    }

    async savePlatformObject(key, buffer, contentType) {
        const { PutObjectCommand } = loadS3();
        await this.getClient().send(new PutObjectCommand({
            Bucket: this.bucketName(),
            Key: this.platformKey(key),
            Body: buffer,
            ContentType: contentType,
            CacheControl: "public, max-age=31536000, immutable",
        }));
    }

    /**
     * A short-lived link the phone uploads one file to directly (form clips are too big to pass through the API).
     * The type and exact size are signed, so a different file is refused by R2. Check the object afterwards
     * (objectInfo + readStart) before trusting it.
     */
    async getUploadUrl(tenantId, filename, contentType, contentLength, expiresInSeconds = 900) {
        const { PutObjectCommand, getSignedUrl } = loadS3();
        return getSignedUrl(
            this.getClient(),
            new PutObjectCommand({
                Bucket: this.bucketName(),
                Key: this.objectKey(tenantId, path.basename(filename)),
                ContentType: contentType,
                ContentLength: contentLength,
            }),
            { expiresIn: expiresInSeconds, signableHeaders: new Set(["content-type", "content-length"]) }
        );
    }

    /** Starts a multipart upload (form clips go up in parts so a dropped part is retried alone). */
    async startMultipart(tenantId, filename, contentType) {
        const { CreateMultipartUploadCommand } = loadS3();
        const out = await this.getClient().send(new CreateMultipartUploadCommand({
            Bucket: this.bucketName(),
            Key: this.objectKey(tenantId, path.basename(filename)),
            ContentType: contentType,
        }));
        return out.UploadId;
    }

    /** One signed link per part; each part's exact size is signed, like getUploadUrl. */
    async getPartUrls(tenantId, filename, uploadId, sizes, expiresInSeconds = 900) {
        const { UploadPartCommand, getSignedUrl } = loadS3();
        const Key = this.objectKey(tenantId, path.basename(filename));
        return Promise.all(sizes.map((size, i) => getSignedUrl(
            this.getClient(),
            new UploadPartCommand({ Bucket: this.bucketName(), Key, UploadId: uploadId, PartNumber: i + 1, ContentLength: size }),
            { expiresIn: expiresInSeconds, signableHeaders: new Set(["content-length"]) }
        )));
    }

    async completeMultipart(tenantId, filename, uploadId, parts) {
        const { CompleteMultipartUploadCommand } = loadS3();
        await this.getClient().send(new CompleteMultipartUploadCommand({
            Bucket: this.bucketName(),
            Key: this.objectKey(tenantId, path.basename(filename)),
            UploadId: uploadId,
            MultipartUpload: { Parts: parts.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })) },
        }));
    }

    /** Drops the stored parts of an upload that will not finish; an upload already gone is fine. */
    async abortMultipart(tenantId, filename, uploadId) {
        const { AbortMultipartUploadCommand } = loadS3();
        try {
            await this.getClient().send(new AbortMultipartUploadCommand({
                Bucket: this.bucketName(),
                Key: this.objectKey(tenantId, path.basename(filename)),
                UploadId: uploadId,
            }));
        } catch (err) {
            if (err?.name === "NoSuchUpload" || err?.$metadata?.httpStatusCode === 404) return;
            throw err;
        }
    }

    /** Size and type of a stored file, or null when it is not there. */
    async objectInfo(tenantId, filename) {
        const { HeadObjectCommand } = loadS3();
        try {
            const out = await this.getClient().send(new HeadObjectCommand({
                Bucket: this.bucketName(),
                Key: this.objectKey(tenantId, path.basename(filename)),
            }));
            return { size: Number(out.ContentLength) || 0, contentType: out.ContentType || null };
        } catch (err) {
            const status = err?.$metadata?.httpStatusCode;
            if (err?.name === "NoSuchKey" || err?.name === "NotFound" || status === 404) return null;
            throw err;
        }
    }

    /** The first `bytes` bytes of a stored file, to check what it really is. */
    async readStart(tenantId, filename, bytes = 32) {
        const { GetObjectCommand } = loadS3();
        const out = await this.getClient().send(new GetObjectCommand({
            Bucket: this.bucketName(),
            Key: this.objectKey(tenantId, path.basename(filename)),
            Range: `bytes=0-${bytes - 1}`,
        }));
        return Buffer.from(await out.Body.transformToByteArray());
    }

    async getSignedUrl(tenantId, filename, expiresInSeconds = 3600) {
        const safe = path.basename(filename);
        const publicBase = (process.env.R2_PUBLIC_URL || "").replace(/\/+$/, "");
        if (publicBase && String(safe).startsWith("logo-")) {
            return `${publicBase}/${tenantId}/${encodeURIComponent(safe)}`;
        }

        const { GetObjectCommand, getSignedUrl } = loadS3();
        return getSignedUrl(
            this.getClient(),
            new GetObjectCommand({
                Bucket: this.bucketName(),
                Key: this.objectKey(tenantId, safe),
            }),
            { expiresIn: expiresInSeconds }
        );
    }

    async sumTenantBytes(tenantId) {
        if (!tenantId || !this.bucketName()) return 0;
        const { ListObjectsV2Command } = loadS3();
        let total = 0;
        let continuationToken;
        do {
            const out = await this.getClient().send(new ListObjectsV2Command({
                Bucket: this.bucketName(),
                Prefix: `${tenantId}/`,
                ContinuationToken: continuationToken,
            }));
            for (const item of out.Contents || []) {
                total += item.Size || 0;
            }
            continuationToken = out.IsTruncated ? out.NextContinuationToken : undefined;
        } while (continuationToken);
        return total;
    }

    async deleteTenantStorage(tenantId) {
        if (!tenantId || !this.bucketName()) return;
        const { ListObjectsV2Command, DeleteObjectCommand } = loadS3();
        let continuationToken;
        do {
            const out = await this.getClient().send(new ListObjectsV2Command({
                Bucket: this.bucketName(),
                Prefix: `${tenantId}/`,
                ContinuationToken: continuationToken,
            }));
            for (const item of out.Contents || []) {
                await this.getClient().send(new DeleteObjectCommand({
                    Bucket: this.bucketName(),
                    Key: item.Key,
                }));
            }
            continuationToken = out.IsTruncated ? out.NextContinuationToken : undefined;
        } while (continuationToken);
    }

    /**
     * Non-fatal readiness probe for platform health (ListObjects with max 1 key).
     */
    async probeHealth() {
        const started = Date.now();
        try {
            this.assertConfigured();
            const { ListObjectsV2Command } = loadS3();
            await this.getClient().send(new ListObjectsV2Command({
                Bucket: this.bucketName(),
                MaxKeys: 1,
            }));
            return { ok: true, latencyMs: Date.now() - started, bucket: this.bucketName() };
        } catch (error) {
            return {
                ok: false,
                latencyMs: Date.now() - started,
                bucket: this.bucketName() || null,
                error: error.message,
            };
        }
    }
}

module.exports = new StorageService();
module.exports.StorageService = StorageService;
