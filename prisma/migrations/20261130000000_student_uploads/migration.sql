CREATE TABLE "uploads" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "mimeType" TEXT NOT NULL,
    "cloudinaryAssetId" TEXT NOT NULL,
    "cloudinaryUrl" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "uploads_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "uploads_cloudinaryAssetId_key" ON "uploads"("cloudinaryAssetId");
CREATE INDEX "uploads_studentId_createdAt_idx" ON "uploads"("studentId", "createdAt");

ALTER TABLE "uploads" ADD CONSTRAINT "uploads_studentId_fkey"
    FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
