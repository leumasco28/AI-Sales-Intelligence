-- CreateEnum
CREATE TYPE "AssessmentStatus" AS ENUM ('DRAFT', 'RUNNING', 'COMPLETED', 'FAILED', 'REVIEWED', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "business_assessment_rubrics" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "business_profile_id" UUID NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "version" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "criteria" JSONB NOT NULL,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "business_assessment_rubrics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prospect_business_assessments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "prospect_id" UUID NOT NULL,
    "business_profile_id" UUID NOT NULL,
    "research_run_id" UUID,
    "rubric_id" UUID NOT NULL,
    "rubric_version" INTEGER NOT NULL,
    "status" "AssessmentStatus" NOT NULL DEFAULT 'DRAFT',
    "fit_level" VARCHAR(20),
    "score" DOUBLE PRECISION,
    "confidence" DOUBLE PRECISION,
    "rationale" TEXT,
    "criteria" JSONB,
    "matched_signals" JSONB,
    "recommended_products" JSONB,
    "missing_info" JSONB,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "review_note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "prospect_business_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "business_assessment_rubrics_organization_id_idx" ON "business_assessment_rubrics"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "business_assessment_rubrics_business_profile_id_version_key" ON "business_assessment_rubrics"("business_profile_id", "version");

-- CreateIndex
CREATE INDEX "prospect_business_assessments_organization_id_prospect_id_b_idx" ON "prospect_business_assessments"("organization_id", "prospect_id", "business_profile_id");

-- CreateIndex
CREATE INDEX "prospect_business_assessments_research_run_id_idx" ON "prospect_business_assessments"("research_run_id");

-- CreateIndex
CREATE INDEX "prospect_business_assessments_business_profile_id_idx" ON "prospect_business_assessments"("business_profile_id");

-- AddForeignKey
ALTER TABLE "business_assessment_rubrics" ADD CONSTRAINT "business_assessment_rubrics_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_assessment_rubrics" ADD CONSTRAINT "business_assessment_rubrics_business_profile_id_fkey" FOREIGN KEY ("business_profile_id") REFERENCES "business_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_assessment_rubrics" ADD CONSTRAINT "business_assessment_rubrics_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospect_business_assessments" ADD CONSTRAINT "prospect_business_assessments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospect_business_assessments" ADD CONSTRAINT "prospect_business_assessments_prospect_id_fkey" FOREIGN KEY ("prospect_id") REFERENCES "prospects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospect_business_assessments" ADD CONSTRAINT "prospect_business_assessments_business_profile_id_fkey" FOREIGN KEY ("business_profile_id") REFERENCES "business_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospect_business_assessments" ADD CONSTRAINT "prospect_business_assessments_research_run_id_fkey" FOREIGN KEY ("research_run_id") REFERENCES "research_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospect_business_assessments" ADD CONSTRAINT "prospect_business_assessments_rubric_id_fkey" FOREIGN KEY ("rubric_id") REFERENCES "business_assessment_rubrics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospect_business_assessments" ADD CONSTRAINT "prospect_business_assessments_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- Unicidad de evaluaciones con ejecución de investigación (Prisma no expresa índices parciales).
CREATE UNIQUE INDEX "prospect_business_assessments_with_run_key"
  ON "prospect_business_assessments" ("organization_id", "prospect_id", "business_profile_id", "research_run_id")
  WHERE "research_run_id" IS NOT NULL;

-- Unicidad de evaluaciones SIN ejecución (dos NULL no serían iguales con un @@unique normal).
CREATE UNIQUE INDEX "prospect_business_assessments_without_run_key"
  ON "prospect_business_assessments" ("organization_id", "prospect_id", "business_profile_id")
  WHERE "research_run_id" IS NULL;