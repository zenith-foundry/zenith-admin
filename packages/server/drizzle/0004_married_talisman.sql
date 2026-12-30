CREATE INDEX "announcement_reads_user_announcement_idx" ON "announcement_reads" USING btree ("user_id","announcement_id");--> statement-breakpoint
CREATE INDEX "workflow_tasks_assignee_status_created_id_idx" ON "workflow_tasks" USING btree ("assignee_id","status","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "workflow_tasks_assignee_status_action_idx" ON "workflow_tasks" USING btree ("assignee_id","status","action_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "ai_kb_chunks_kb_doc_id_idx" ON "ai_kb_chunks" USING btree ("kb_id","doc_id","id");--> statement-breakpoint
CREATE INDEX "ai_kb_documents_kb_created_idx" ON "ai_kb_documents" USING btree ("kb_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "ai_kb_documents_kb_source_url_idx" ON "ai_kb_documents" USING btree ("kb_id","source_url");--> statement-breakpoint
CREATE INDEX "members_tenant_status_level_created_idx" ON "members" USING btree ("tenant_id","status","level_id","created_at");