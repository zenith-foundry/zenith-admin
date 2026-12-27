CREATE TYPE "public"."ops_host_transport" AS ENUM('ssh', 'agent');--> statement-breakpoint
ALTER TABLE "ops_hosts" ADD COLUMN "transport" "ops_host_transport" DEFAULT 'ssh' NOT NULL;--> statement-breakpoint
ALTER TABLE "ops_hosts" ADD COLUMN "agent_url" varchar(512);--> statement-breakpoint
ALTER TABLE "ops_hosts" ADD COLUMN "agent_token_encrypted" text;