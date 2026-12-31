DROP INDEX "user_events_page_idx";--> statement-breakpoint
ALTER TABLE "members" ALTER COLUMN "birthday" SET DATA TYPE date USING NULLIF(btrim("birthday"), '')::date;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "birthday_month_day" integer GENERATED ALWAYS AS (extract(month from birthday)::integer * 100 + extract(day from birthday)::integer) STORED;--> statement-breakpoint
CREATE INDEX "async_task_configuration_snapshots_tenant_idx" ON "public"."async_task_configuration_snapshots" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "replay_sessions_trigger_types_idx" ON "replay_sessions" USING gin (jsonb_path_query_array("triggers", '$[*].type'));--> statement-breakpoint
CREATE INDEX "members_active_birthday_idx" ON "members" USING btree ("birthday_month_day") WHERE "members"."status" = 'active' and "members"."deleted_at" is null and "members"."deactivation_requested_at" is null;--> statement-breakpoint
CREATE INDEX "user_events_page_idx" ON "user_events" USING btree ("page_path" varchar_pattern_ops);
