-- CreateEnum
CREATE TYPE "DiscoveryRunStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DISCARDED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ActivityType" ADD VALUE 'PROSPECT_CORRECTED';
ALTER TYPE "ActivityType" ADD VALUE 'DISCOVERY_RUN_CREATED';
ALTER TYPE "ActivityType" ADD VALUE 'DISCOVERY_RUN_FINISHED';
ALTER TYPE "ActivityType" ADD VALUE 'DISCOVERY_RUN_CANCELLED';
ALTER TYPE "ActivityType" ADD VALUE 'PROSPECT_REVIEWED';

-- DropIndex
DROP INDEX "prospects_organization_id_domain_key";

-- AlterTable
ALTER TABLE "campaigns" ADD COLUMN     "campaign_limits" JSONB,
ADD COLUMN     "customer_profile" JSONB,
ADD COLUMN     "search_config" JSONB,
ADD COLUMN     "target_industries" VARCHAR(150)[] DEFAULT ARRAY[]::VARCHAR(150)[],
ADD COLUMN     "target_locations" JSONB;

-- AlterTable
ALTER TABLE "prospects" ADD COLUMN     "dedupe_key" VARCHAR(300) NOT NULL,
ADD COLUMN     "discovery_meta" JSONB,
ADD COLUMN     "first_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "normalized_name" VARCHAR(200) NOT NULL;

-- AlterTable
ALTER TABLE "campaign_prospects" ADD COLUMN     "discovery_provider" VARCHAR(50),
ADD COLUMN     "discovery_run_id" UUID,
ADD COLUMN     "retrieved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "review_note" TEXT,
ADD COLUMN     "review_status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "reviewed_at" TIMESTAMPTZ(6),
ADD COLUMN     "reviewed_by" UUID,
ADD COLUMN     "source_url" TEXT;

-- AlterTable
ALTER TABLE "sources" ADD COLUMN     "provider_id" VARCHAR(50),
ADD COLUMN     "source_key" VARCHAR(300);

-- CreateTable
CREATE TABLE "campaign_products" (
    "campaign_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "added_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_products_pkey" PRIMARY KEY ("campaign_id","product_id")
);

-- CreateTable
CREATE TABLE "discovery_runs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "idempotency_key" VARCHAR(200) NOT NULL,
    "status" "DiscoveryRunStatus" NOT NULL DEFAULT 'PENDING',
    "providers" VARCHAR(50)[] DEFAULT ARRAY[]::VARCHAR(50)[],
    "query" JSONB,
    "input_csv" TEXT,
    "bull_job_id" VARCHAR(100),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "found_count" INTEGER NOT NULL DEFAULT 0,
    "created_count" INTEGER NOT NULL DEFAULT 0,
    "enriched_count" INTEGER NOT NULL DEFAULT 0,
    "duplicate_count" INTEGER NOT NULL DEFAULT 0,
    "invalid_count" INTEGER NOT NULL DEFAULT 0,
    "provider_stats" JSONB,
    "error_message" TEXT,
    "cancel_requested_at" TIMESTAMPTZ(6),
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "discovery_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prospect_corrections" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "prospect_id" UUID NOT NULL,
    "corrected_by" UUID,
    "changes" JSONB NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prospect_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "campaign_products_product_id_idx" ON "campaign_products"("product_id");

-- CreateIndex
CREATE INDEX "discovery_runs_campaign_id_created_at_idx" ON "discovery_runs"("campaign_id", "created_at");

-- CreateIndex
CREATE INDEX "discovery_runs_organization_id_status_idx" ON "discovery_runs"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "discovery_runs_organization_id_idempotency_key_key" ON "discovery_runs"("organization_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "prospect_corrections_prospect_id_created_at_idx" ON "prospect_corrections"("prospect_id", "created_at");

-- CreateIndex
CREATE INDEX "prospect_corrections_organization_id_idx" ON "prospect_corrections"("organization_id");

-- CreateIndex
CREATE INDEX "prospects_organization_id_domain_idx" ON "prospects"("organization_id", "domain");

-- CreateIndex
CREATE UNIQUE INDEX "prospects_organization_id_dedupe_key_key" ON "prospects"("organization_id", "dedupe_key");

-- CreateIndex
CREATE INDEX "campaign_prospects_discovery_run_id_idx" ON "campaign_prospects"("discovery_run_id");

-- CreateIndex
CREATE INDEX "campaign_prospects_campaign_id_review_status_idx" ON "campaign_prospects"("campaign_id", "review_status");

-- CreateIndex
CREATE UNIQUE INDEX "sources_prospect_id_source_key_key" ON "sources"("prospect_id", "source_key");

-- AddForeignKey
ALTER TABLE "campaign_prospects" ADD CONSTRAINT "campaign_prospects_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_prospects" ADD CONSTRAINT "campaign_prospects_discovery_run_id_fkey" FOREIGN KEY ("discovery_run_id") REFERENCES "discovery_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_products" ADD CONSTRAINT "campaign_products_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_products" ADD CONSTRAINT "campaign_products_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discovery_runs" ADD CONSTRAINT "discovery_runs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discovery_runs" ADD CONSTRAINT "discovery_runs_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospect_corrections" ADD CONSTRAINT "prospect_corrections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospect_corrections" ADD CONSTRAINT "prospect_corrections_prospect_id_fkey" FOREIGN KEY ("prospect_id") REFERENCES "prospects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospect_corrections" ADD CONSTRAINT "prospect_corrections_corrected_by_fkey" FOREIGN KEY ("corrected_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

