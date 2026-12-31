-- D1 SQLite schema mirroring server/dbextensions/ERC20DBExtensions.ts
-- Large 256-bit integers (targets, difficulties, hashrates, token amounts)
-- are stored as TEXT to avoid IEEE-754 floating-point precision loss.

CREATE TABLE IF NOT EXISTS erc20_mints (
  contract_address TEXT NOT NULL,
  epoch_count INTEGER NOT NULL,
  account_address TEXT NOT NULL,
  amount TEXT NOT NULL,
  block_number INTEGER NOT NULL,
  last_updated_at INTEGER NOT NULL,
  hashrate_avg8mint TEXT,
  estimated_difficulty TEXT,
  estimated_difficulty_target TEXT,
  PRIMARY KEY (contract_address, epoch_count)
);

CREATE INDEX IF NOT EXISTS idx_erc20_mints_contract_epoch_desc
  ON erc20_mints (contract_address, epoch_count DESC);

CREATE INDEX IF NOT EXISTS idx_erc20_mints_contract_hashrate_epoch
  ON erc20_mints (contract_address, hashrate_avg8mint, epoch_count DESC);

CREATE TABLE IF NOT EXISTS erc20_difficulty_eras (
  contract_address TEXT NOT NULL,
  difficulty_era INTEGER NOT NULL,
  estimated_difficulty_target TEXT NOT NULL,
  estimated_difficulty TEXT NOT NULL,
  PRIMARY KEY (contract_address, difficulty_era)
);

CREATE TABLE IF NOT EXISTS erc20_balances (
  contract_address TEXT NOT NULL,
  account_address TEXT NOT NULL,
  amount TEXT NOT NULL,
  last_updated_at INTEGER NOT NULL,
  PRIMARY KEY (contract_address, account_address)
);

CREATE TABLE IF NOT EXISTS erc20_transfers (
  contract_address TEXT NOT NULL,
  from_address TEXT NOT NULL,
  to_address TEXT NOT NULL,
  amount TEXT NOT NULL,
  last_updated_at INTEGER NOT NULL,
  PRIMARY KEY (contract_address, from_address, to_address)
);

CREATE TABLE IF NOT EXISTS erc20_approvals (
  contract_address TEXT NOT NULL,
  owner_address TEXT NOT NULL,
  spender_address TEXT NOT NULL,
  amount TEXT NOT NULL,
  last_updated_at INTEGER NOT NULL,
  PRIMARY KEY (contract_address, owner_address, spender_address)
);
