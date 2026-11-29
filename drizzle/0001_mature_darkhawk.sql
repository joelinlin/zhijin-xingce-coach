CREATE TABLE `sync_history` (
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`revision` integer NOT NULL,
	`snapshot` text NOT NULL,
	`captured_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `kind`, `revision`)
);
