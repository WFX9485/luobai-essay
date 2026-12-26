-- 附件：文件本体存在 KV（binding ATTACHMENTS），这张表只存文件信息和 kv_key
CREATE TABLE `attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`post_id` integer,
	`owner_id` integer NOT NULL,
	`filename` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`kind` text DEFAULT 'doc' NOT NULL,
	`kv_key` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `attachments_post_idx` ON `attachments` (`post_id`);
--> statement-breakpoint
CREATE INDEX `attachments_owner_idx` ON `attachments` (`owner_id`);
