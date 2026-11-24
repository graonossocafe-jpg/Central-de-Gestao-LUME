CREATE TABLE "lume_assignments" (
	"id" text PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"user_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"kind" text DEFAULT 'mentor' NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "lume_users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lume_enrollments" (
	"id" text PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"participant_id" text NOT NULL,
	"product_id" text NOT NULL,
	"product_name" text NOT NULL,
	"product_version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"mode" text NOT NULL,
	"ecosystem_start" date NOT NULL,
	"ecosystem_end" date NOT NULL,
	"program_start" date,
	"program_end" date,
	"sessions_total" integer NOT NULL,
	"extra_onboarding" boolean NOT NULL,
	"contract_reference" text NOT NULL,
	"reason" text NOT NULL,
	"request_id" text NOT NULL,
	"author_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lume_participants" (
	"id" text PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"owner_id" text,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"product_id" text DEFAULT 'jornada' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"goal" text DEFAULT '' NOT NULL,
	"point_a" text DEFAULT '' NOT NULL,
	"point_b" text DEFAULT '' NOT NULL,
	"mentor" text DEFAULT '' NOT NULL,
	"color" text DEFAULT '#CF8F62' NOT NULL,
	"onboarding_progress" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lume_products" (
	"id" text PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"product_key" text NOT NULL,
	"description" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lume_activity" (
	"id" text PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"participant_id" text,
	"owner_id" text NOT NULL,
	"visibility" text DEFAULT 'team' NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"kind" text NOT NULL,
	"author" text NOT NULL,
	"previous" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lume_contacts" (
	"id" text PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"participant_id" text NOT NULL,
	"type" text NOT NULL,
	"summary" text NOT NULL,
	"author" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lume_game_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"participant_id" text NOT NULL,
	"action" text NOT NULL,
	"rule_version" integer NOT NULL,
	"points" integer NOT NULL,
	"effective_date" date,
	"status" text NOT NULL,
	"origin" text NOT NULL,
	"source_key" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lume_meetings" (
	"id" text PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"participant_id" text NOT NULL,
	"enrollment_id" text,
	"title" text NOT NULL,
	"type" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"duration" integer DEFAULT 60 NOT NULL,
	"mentor" text NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"request_id" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lume_settings" (
	"scope" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"big_five_url" text DEFAULT '' NOT NULL,
	"predominance_url" text DEFAULT '' NOT NULL,
	"community_url" text DEFAULT '' NOT NULL,
	"hotmart_video_url" text DEFAULT '' NOT NULL,
	"external_test_instructions" text DEFAULT '' NOT NULL,
	"kit_description" text DEFAULT 'Café de 250 gramas — referência da Jornada. Composição dos demais produtos a confirmar.' NOT NULL,
	"operation_name" text DEFAULT 'Gean' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lume_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"owner_id" text NOT NULL,
	"participant_id" text,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'week' NOT NULL,
	"priority" text DEFAULT 'medium' NOT NULL,
	"due_date" date,
	"planned_date" date,
	"assignee" text DEFAULT '' NOT NULL,
	"area" text DEFAULT 'Operação' NOT NULL,
	"visibility" text DEFAULT 'team' NOT NULL,
	"origin" text DEFAULT 'manual' NOT NULL,
	"trigger_key" text,
	"archived" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lume_assignments" ADD CONSTRAINT "lume_assignments_user_id_lume_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."lume_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lume_enrollments" ADD CONSTRAINT "lume_enrollments_participant_id_lume_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."lume_participants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lume_activity" ADD CONSTRAINT "lume_activity_participant_id_lume_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."lume_participants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lume_contacts" ADD CONSTRAINT "lume_contacts_participant_id_lume_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."lume_participants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lume_game_entries" ADD CONSTRAINT "lume_game_entries_participant_id_lume_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."lume_participants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lume_meetings" ADD CONSTRAINT "lume_meetings_participant_id_lume_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."lume_participants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lume_meetings" ADD CONSTRAINT "lume_meetings_enrollment_id_lume_enrollments_id_fk" FOREIGN KEY ("enrollment_id") REFERENCES "public"."lume_enrollments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lume_tasks" ADD CONSTRAINT "lume_tasks_participant_id_lume_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."lume_participants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lume_assignment_unique" ON "lume_assignments" USING btree ("scope","user_id","participant_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "lume_enrollment_request_unique" ON "lume_enrollments" USING btree ("scope","request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lume_participant_email_unique" ON "lume_participants" USING btree ("scope","email");--> statement-breakpoint
CREATE UNIQUE INDEX "lume_participant_owner_unique" ON "lume_participants" USING btree ("scope","owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lume_product_scope_unique" ON "lume_products" USING btree ("scope","product_key");--> statement-breakpoint
CREATE UNIQUE INDEX "lume_game_source_unique" ON "lume_game_entries" USING btree ("scope","source_key");--> statement-breakpoint
CREATE UNIQUE INDEX "lume_meeting_request_unique" ON "lume_meetings" USING btree ("scope","request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lume_task_trigger_unique" ON "lume_tasks" USING btree ("scope","trigger_key");