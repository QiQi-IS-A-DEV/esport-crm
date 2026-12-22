-- Minimal Twenty tables for the disposable local cluster. Portal tables and triggers
-- come directly from the application, so their migrations are exercised too.
CREATE SCHEMA core;
CREATE SCHEMA fixture;
CREATE TABLE core.workspace (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "databaseSchema" text, "displayName" text,
  "inviteHash" text, "deletedAt" timestamptz, "createdAt" timestamptz DEFAULT now()
);
INSERT INTO core.workspace ("databaseSchema", "displayName", "inviteHash") VALUES ('fixture', 'HQ Test', 'local-invite');
CREATE TABLE core."userWorkspace" (
  id uuid PRIMARY KEY, "userId" uuid, "workspaceId" uuid, "deletedAt" timestamptz
);
CREATE TABLE core.role (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), label text UNIQUE, "workspaceId" uuid,
  "isSystemSideEffect" boolean DEFAULT false, "createdAt" timestamptz DEFAULT now()
);
CREATE TABLE core."roleTarget" ("userWorkspaceId" uuid, "roleId" uuid);
CREATE TABLE fixture.record (
  id uuid DEFAULT gen_random_uuid(), "createdAt" timestamptz DEFAULT now(), "updatedAt" timestamptz DEFAULT now(),
  "deletedAt" timestamptz, "createdBySource" text, "createdByName" text, "createdByWorkspaceMemberId" uuid,
  "updatedBySource" text, "updatedByName" text, "updatedByWorkspaceMemberId" uuid
);
CREATE TABLE fixture."workspaceMember" (
  LIKE fixture.record INCLUDING DEFAULTS, PRIMARY KEY (id),
  "nameFirstName" text, "nameLastName" text, "userEmail" text, "userId" uuid
);
CREATE TABLE fixture._team (
  LIKE fixture.record INCLUDING DEFAULTS, PRIMARY KEY (id),
  name text, "gameTitle" text DEFAULT 'VALORANT', "teamStatus" text DEFAULT 'RECRUITING',
  "teamManager" text, "contactEmailPrimaryEmail" text, "contactPhonePrimaryPhoneNumber" text
);
CREATE TABLE fixture._player (
  LIKE fixture.record INCLUDING DEFAULTS, PRIMARY KEY (id),
  name text, nickname text, "inGameRole" text, "dateOfBirth" date, "emailPrimaryEmail" text,
  "phonePrimaryPhoneNumber" text, "teamId" uuid, "contractStatus" text,
  "contractStartDate" date, "contractEndDate" date
);
CREATE TABLE fixture.company (
  LIKE fixture.record INCLUDING DEFAULTS, PRIMARY KEY (id), name text,
  "accountOwnerId" uuid, "partnerType" text, "domainNamePrimaryLinkUrl" text, "addressAddressCity" text,
  "annualRevenueAmountMicros" bigint, "annualRevenueCurrencyCode" text
);
CREATE TABLE fixture.person (
  LIKE fixture.record INCLUDING DEFAULTS, PRIMARY KEY (id),
  "companyId" uuid, "nameFirstName" text, "nameLastName" text, "emailsPrimaryEmail" text,
  "phonesPrimaryPhoneNumber" text, "jobTitle" text
);
CREATE TABLE fixture.opportunity (
  LIKE fixture.record INCLUDING DEFAULTS, PRIMARY KEY (id), name text, stage text DEFAULT 'NEW',
  "ownerId" uuid, "amountAmountMicros" bigint, "amountCurrencyCode" text, "closeDate" date,
  "contractStartDate" date, "contractEndDate" date, "contractDuration" text, "committedBenefits" text,
  "companyId" uuid, "pointOfContactId" uuid
);
