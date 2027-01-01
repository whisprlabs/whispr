CREATE TABLE "mail" (
	"id" uuid PRIMARY KEY NOT NULL,
	"blob_id" uuid NOT NULL,
	"sender_id" uuid,
	"sender_device_id" uuid,
	"sender_key" text,
	"outside_for" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_addresses" (
	"name" text PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"active" boolean NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_deliveries" (
	"mail_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"sealed_key" text NOT NULL,
	CONSTRAINT "mail_deliveries_mail_id_device_id_pk" PRIMARY KEY("mail_id","device_id")
);
--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "mail_key" text;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "mail_key_signature" text;--> statement-breakpoint
ALTER TABLE "mail" ADD CONSTRAINT "mail_blob_id_blobs_id_fk" FOREIGN KEY ("blob_id") REFERENCES "public"."blobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail" ADD CONSTRAINT "mail_sender_id_users_id_fk" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail" ADD CONSTRAINT "mail_outside_for_users_id_fk" FOREIGN KEY ("outside_for") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_addresses" ADD CONSTRAINT "mail_addresses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_deliveries" ADD CONSTRAINT "mail_deliveries_mail_id_mail_id_fk" FOREIGN KEY ("mail_id") REFERENCES "public"."mail"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_deliveries" ADD CONSTRAINT "mail_deliveries_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mail_blob" ON "mail" USING btree ("blob_id");--> statement-breakpoint
CREATE INDEX "mail_outside_for" ON "mail" USING btree ("outside_for");--> statement-breakpoint
CREATE INDEX "mail_addresses_user" ON "mail_addresses" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "mail_deliveries_device" ON "mail_deliveries" USING btree ("device_id");