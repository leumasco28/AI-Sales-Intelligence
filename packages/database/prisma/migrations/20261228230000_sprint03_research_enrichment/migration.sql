-- CreateEnum
CREATE TYPE "ResearchRunStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FindingKind" AS ENUM ('VERIFIED_FACT', 'SOURCE_REPORTED', 'AI_INTERPRETATION', 'HYPOTHESIS', 'MISSING');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('UNVERIFIED', 'CORROBORATED', 'HUMAN_VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "FindingReviewStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'CORRECTED');

-- CreateEnum
CREATE TYPE "ExtractionMethod" AS ENUM ('MANUAL', 'CSV_IMPORT', 'AI_EXTRACTION', 'RULE');

-- CreateEnum
CREATE TYPE "ResearchSourceKind" AS ENUM ('MANUAL_NOTE', 'CSV_IMPORT', 'USER_URL', 'COMPANY_WEBSITE', 'SEARCH_API', 'DIRECTORY');

-- CreateEnum
CREATE TYPE "DataSubjectType" AS ENUM ('COMPANY', 'PERSON', 'MIXED');

-- AlterTable
ALTER TABLE "campaigns" ADD COLUMN     "research_config" JSONB;

-- AlterTable
ALTER TABLE "contacts" ADD COLUMN     "data_subject_type" "DataSubjectType" NOT NULL DEFAULT 'PERSON',
ADD COLUMN     "do_not_contact" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "last_verified_at" TIMESTAMPTZ(6),
ADD COLUMN     "legal_basis" VARCHAR(50),
ADD COLUMN     "purpose" VARCHAR(50);

-- AlterTable
ALTER TABLE "research_reports" ADD COLUMN     "confidence" DOUBLE PRECISION,
ADD COLUMN     "missing_info" JSONB,
ADD COLUMN     "research_run_id" UUID,
ADD COLUMN     "review_status" "FindingReviewStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "reviewed_at" TIMESTAMPTZ(6),
ADD COLUMN     "reviewed_by" UUID,
ADD COLUMN     "updated_at" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "sources" ADD COLUMN     "content_hash" VARCHAR(64),
ADD COLUMN     "content_type" VARCHAR(100),
ADD COLUMN     "excerpt" TEXT,
ADD COLUMN     "http_status" INTEGER,
ADD COLUMN     "purged_at" TIMESTAMPTZ(6),
ADD COLUMN     "retention_until" TIMESTAMPTZ(6),
ADD COLUMN     "source_kind" "ResearchSourceKind";

-- Backfill seguro de source_key para filas antiguas (antes del SET NOT NULL).
-- Clave determinista y truncada: provider/url + hash del id para unicidad.
UPDATE "sources"
   SET "source_key" = left(coalesce("provider_id", 'manual') || ':' || coalesce("url", 'sin-url'), 250)
                      || ':' || left(md5("id"::text), 40)
 WHERE "source_key" IS NULL;

ALTER TABLE "sources" ALTER COLUMN "source_key" SET NOT NULL;

-- CreateTable
CREATE TABLE "research_runs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "prospect_id" UUID NOT NULL,
    "campaign_id" UUID,
    "idempotency_key" VARCHAR(200) NOT NULL,
    "status" "ResearchRunStatus" NOT NULL DEFAULT 'PENDING',
    "providers" VARCHAR(50)[] DEFAULT ARRAY[]::VARCHAR(50)[],
    "config" JSONB,
    "input_notes" TEXT,
    "input_csv" TEXT,
    "ai_provider" VARCHAR(100),
    "ai_model" VARCHAR(150),
    "bull_job_id" VARCHAR(100),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sources_count" INTEGER NOT NULL DEFAULT 0,
    "findings_count" INTEGER NOT NULL DEFAULT 0,
    "missing_count" INTEGER NOT NULL DEFAULT 0,
    "ai_calls" INTEGER NOT NULL DEFAULT 0,
    "tokens_input" INTEGER,
    "tokens_output" INTEGER,
    "provider_stats" JSONB,
    "error_message" TEXT,
    "cancel_requested_at" TIMESTAMPTZ(6),
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "research_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "research_findings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "research_run_id" UUID NOT NULL,
    "prospect_id" UUID NOT NULL,
    "source_id" UUID,
    "finding_key" VARCHAR(128) NOT NULL,
    "category" VARCHAR(40) NOT NULL,
    "claim" TEXT NOT NULL,
    "kind" "FindingKind" NOT NULL,
    "confidence" REAL NOT NULL,
    "verification_status" "VerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "extraction_method" "ExtractionMethod" NOT NULL,
    "evidence_quote" TEXT,
    "content_hash" VARCHAR(64),
    "review_status" "FindingReviewStatus" NOT NULL DEFAULT 'PENDING',
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "review_note" TEXT,
    "supersedes_id" UUID,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "research_findings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "research_finding_corrections" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "finding_id" UUID NOT NULL,
    "corrected_by" UUID,
    "changes" JSONB NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "research_finding_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "research_finding_evidence" (
    "id" UUID NOT NULL,
    "finding_id" UUID NOT NULL,
    "source_id" UUID,
    "quote" TEXT,
    "content_hash" VARCHAR(64),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "research_finding_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_invocations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "research_run_id" UUID,
    "provider" VARCHAR(50) NOT NULL,
    "model" VARCHAR(150) NOT NULL,
    "purpose" VARCHAR(50) NOT NULL,
    "input_hash" VARCHAR(64) NOT NULL,
    "output_json" JSONB,
    "status" VARCHAR(30) NOT NULL,
    "tokens_input" INTEGER,
    "tokens_output" INTEGER,
    "duration_ms" INTEGER,
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_invocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "research_runs_prospect_id_created_at_idx" ON "research_runs"("prospect_id", "created_at");

-- CreateIndex
CREATE INDEX "research_runs_organization_id_status_idx" ON "research_runs"("organization_id", "status");

-- CreateIndex
CREATE INDEX "research_runs_campaign_id_created_at_idx" ON "research_runs"("campaign_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "research_runs_organization_id_idempotency_key_key" ON "research_runs"("organization_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "research_findings_prospect_id_created_at_idx" ON "research_findings"("prospect_id", "created_at");

-- CreateIndex
CREATE INDEX "research_findings_organization_id_review_status_idx" ON "research_findings"("organization_id", "review_status");

-- CreateIndex
CREATE UNIQUE INDEX "research_findings_research_run_id_finding_key_key" ON "research_findings"("research_run_id", "finding_key");

-- CreateIndex
CREATE INDEX "research_finding_corrections_finding_id_created_at_idx" ON "research_finding_corrections"("finding_id", "created_at");

-- CreateIndex
CREATE INDEX "research_finding_corrections_organization_id_idx" ON "research_finding_corrections"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "research_finding_evidence_finding_id_source_id_key" ON "research_finding_evidence"("finding_id", "source_id");

-- CreateIndex
CREATE INDEX "ai_invocations_organization_id_created_at_idx" ON "ai_invocations"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_invocations_organization_id_input_hash_key" ON "ai_invocations"("organization_id", "input_hash");

-- CreateIndex
CREATE UNIQUE INDEX "research_reports_research_run_id_key" ON "research_reports"("research_run_id");

-- AddForeignKey
ALTER TABLE "research_reports" ADD CONSTRAINT "research_reports_research_run_id_fkey" FOREIGN KEY ("research_run_id") REFERENCES "research_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "research_runs" ADD CONSTRAINT "research_runs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "research_runs" ADD CONSTRAINT "research_runs_prospect_id_fkey" FOREIGN KEY ("prospect_id") REFERENCES "prospects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "research_runs" ADD CONSTRAINT "research_runs_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "research_findings" ADD CONSTRAINT "research_findings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "research_findings" ADD CONSTRAINT "research_findings_research_run_id_fkey" FOREIGN KEY ("research_run_id") REFERENCES "research_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "research_findings" ADD CONSTRAINT "research_findings_prospect_id_fkey" FOREIGN KEY ("prospect_id") REFERENCES "prospects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "research_findings" ADD CONSTRAINT "research_findings_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "research_findings" ADD CONSTRAINT "research_findings_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "research_findings" ADD CONSTRAINT "research_findings_supersedes_id_fkey" FOREIGN KEY ("supersedes_id") REFERENCES "research_findings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "research_finding_corrections" ADD CONSTRAINT "research_finding_corrections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "research_finding_corrections" ADD CONSTRAINT "research_finding_corrections_finding_id_fkey" FOREIGN KEY ("finding_id") REFERENCES "research_findings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "research_finding_corrections" ADD CONSTRAINT "research_finding_corrections_corrected_by_fkey" FOREIGN KEY ("corrected_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "research_finding_evidence" ADD CONSTRAINT "research_finding_evidence_finding_id_fkey" FOREIGN KEY ("finding_id") REFERENCES "research_findings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "research_finding_evidence" ADD CONSTRAINT "research_finding_evidence_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_invocations" ADD CONSTRAINT "ai_invocations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_invocations" ADD CONSTRAINT "ai_invocations_research_run_id_fkey" FOREIGN KEY ("research_run_id") REFERENCES "research_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CHECK de integridad que Prisma no expone: la confianza siempre está en [0, 1].
ALTER TABLE "research_findings"
  ADD CONSTRAINT "research_findings_confidence_check" CHECK ("confidence" >= 0 AND "confidence" <= 1);

