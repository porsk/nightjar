CREATE TABLE "uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"size_bytes" integer NOT NULL,
	"part_size" integer NOT NULL,
	"language" text NOT NULL,
	"entry_id" uuid,
	"entry_date" date,
	"journal_id" uuid,
	"status" text DEFAULT 'receiving' NOT NULL,
	"recording_id" uuid,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uploads_one_target" CHECK (("uploads"."entry_id" IS NULL) <> ("uploads"."entry_date" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;