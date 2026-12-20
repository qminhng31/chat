import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const endpoint = process.env.MINIO_ENDPOINT as string;
const region = process.env.MINIO_REGION as string;
const accessKeyId = process.env.MINIO_ACCESS_KEY as string;
const secretAccessKey = process.env.MINIO_SECRET_KEY as string;

export const MINIO_BUCKET = process.env.MINIO_BUCKET as string;

export const s3 = new S3Client({
  region,
  endpoint,
  credentials: { accessKeyId, secretAccessKey },
  forcePathStyle: true,
});

export async function uploadToMinio(params: {
  bucket?: string;
  key: string;
  buffer: Buffer;
  contentType?: string;
}): Promise<{ bucket: string; key: string; url: string }> {
  const bucket = params.bucket ?? MINIO_BUCKET;

  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: params.key,
      Body: params.buffer,
      ContentType: params.contentType ?? "application/octet-stream",
    })
  );

  const base = endpoint.replace(/\/+$/, "");
  const safeKey = params.key.split("/").map(encodeURIComponent).join("/");
  const url = `${base}/${bucket}/${safeKey}`;
  return { bucket, key: params.key, url };
}

export async function presignGetObject(bucket: string, key: string, expiresSeconds = 300) {
  const cmd = new GetObjectCommand({ Bucket: bucket, Key: key });
  return getSignedUrl(s3, cmd, { expiresIn: expiresSeconds });
}

export async function putObject(params: {
  bucket: string;
  key: string;
  body: Buffer;
  contentType: string;
}) {
  const cmd = new PutObjectCommand({
    Bucket: params.bucket,
    Key: params.key,
    Body: params.body,
    ContentType: params.contentType,
  });
  await s3.send(cmd);
  return { bucket: params.bucket, key: params.key };
}

export async function deleteObject(params: {
  bucket: string;
  key: string;
}) {
  const cmd = new DeleteObjectCommand({
    Bucket: params.bucket,
    Key: params.key,
  });

  await s3.send(cmd);
}