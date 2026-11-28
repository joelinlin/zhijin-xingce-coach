CREATE TABLE `state_chunks` (
	`user_id` text NOT NULL,
	`snapshot` text NOT NULL,
	`part` integer NOT NULL,
	`payload` text NOT NULL,
	PRIMARY KEY(`user_id`, `snapshot`, `part`)
);
--> statement-breakpoint
CREATE TABLE `sync_heads` (
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`revision` integer NOT NULL,
	`snapshot` text NOT NULL,
	PRIMARY KEY(`user_id`, `kind`)
);
