-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "payoutRecipientId" TEXT;

-- AlterTable
ALTER TABLE "PayrollCycle" ADD COLUMN     "approvedById" TEXT;

-- AlterTable
ALTER TABLE "SoftwareApp" ADD COLUMN     "provider" TEXT;

-- AlterTable
ALTER TABLE "Vendor" ADD COLUMN     "payoutRecipientId" TEXT;

-- CreateTable
CREATE TABLE "ExternalLink" (
    "id" TEXT NOT NULL,
    "system" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "status" TEXT,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExternalLink_entityType_entityId_idx" ON "ExternalLink"("entityType", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalLink_system_entityType_entityId_purpose_key" ON "ExternalLink"("system", "entityType", "entityId", "purpose");
