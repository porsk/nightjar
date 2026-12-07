CREATE TABLE "prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "entries" ADD COLUMN "prompt_text" text;--> statement-breakpoint
ALTER TABLE "uploads" ADD COLUMN "prompt_text" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "daily_prompt" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "prompt_source" text DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "prompt_date" date;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "prompt_ref" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "prompt_dismissed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "prompts" ADD CONSTRAINT "prompts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "prompts_user_text" ON "prompts" USING btree ("user_id",lower("text"));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_prompt_source" CHECK ("users"."prompt_source" in ('all', 'own'));