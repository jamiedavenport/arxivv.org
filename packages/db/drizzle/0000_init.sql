CREATE TABLE "harvest_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"from_date" date NOT NULL,
	"until_date" date NOT NULL,
	"records" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "paper_versions" (
	"id" text NOT NULL,
	"version" integer NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"source_type" text,
	"size" text,
	"tree_status" text DEFAULT 'none' NOT NULL,
	"tree_built_at" timestamp with time zone,
	"tree_builder" text,
	"tree_source" text,
	"quality" real,
	"inferred_status" text DEFAULT 'none' NOT NULL,
	"inferred_at" timestamp with time zone,
	"inferred_model" text,
	"inferred_prompt" text,
	CONSTRAINT "paper_versions_id_version_pk" PRIMARY KEY("id","version")
);
--> statement-breakpoint
CREATE TABLE "papers" (
	"id" text PRIMARY KEY NOT NULL,
	"latest_version" integer NOT NULL,
	"title" text NOT NULL,
	"authors" text NOT NULL,
	"abstract" text NOT NULL,
	"categories" text[] NOT NULL,
	"primary_category" text NOT NULL,
	"license" text,
	"doi" text,
	"journal_ref" text,
	"comments" text,
	"report_no" text,
	"submitter" text,
	"harvested_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "paper_versions" ADD CONSTRAINT "paper_versions_id_papers_id_fk" FOREIGN KEY ("id") REFERENCES "public"."papers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "paper_versions_id_idx" ON "paper_versions" USING btree ("id");--> statement-breakpoint
CREATE INDEX "papers_primary_category_idx" ON "papers" USING btree ("primary_category");