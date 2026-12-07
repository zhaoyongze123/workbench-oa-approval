ALTER TABLE `approval_instances` ADD `idempotency_payload_hash` text;--> statement-breakpoint
ALTER TABLE `approval_templates` ADD `lock_version` integer DEFAULT 0 NOT NULL;