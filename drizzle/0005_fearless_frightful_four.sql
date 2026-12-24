CREATE TABLE `room_counter` (
	`id` int NOT NULL,
	`last_number` int NOT NULL DEFAULT 0,
	CONSTRAINT `room_counter_id` PRIMARY KEY(`id`)
);
