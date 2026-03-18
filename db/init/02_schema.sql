CREATE TABLE IF NOT EXISTS parking_zones (
    id              SERIAL PRIMARY KEY,
    osm_id          BIGINT,
    source          VARCHAR(20) NOT NULL,
    layer           SMALLINT NOT NULL,
    geom            geometry(Geometry, 4326) NOT NULL,
    geom_type       VARCHAR(20),
    parking_type    VARCHAR(30),
    side            VARCHAR(10),
    fee             BOOLEAN DEFAULT FALSE,
    access          VARCHAR(20) DEFAULT 'yes',
    capacity        INT,
    maxstay_min     INT,
    is_residents    BOOLEAN DEFAULT FALSE,
    is_disabled     BOOLEAN DEFAULT FALSE,
    confidence      SMALLINT DEFAULT 80,
    city            VARCHAR(100),
    country         VARCHAR(2) DEFAULT 'DE',
    updated_at      TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pz_geom    ON parking_zones USING GIST(geom);
CREATE INDEX IF NOT EXISTS idx_pz_layer   ON parking_zones(layer);
CREATE INDEX IF NOT EXISTS idx_pz_fee     ON parking_zones(fee);
CREATE INDEX IF NOT EXISTS idx_pz_city    ON parking_zones(city);
CREATE INDEX IF NOT EXISTS idx_pz_source  ON parking_zones(source);

CREATE TABLE IF NOT EXISTS parking_rules (
    id              SERIAL PRIMARY KEY,
    zone_id         INT REFERENCES parking_zones(id) ON DELETE CASCADE,
    day_of_week     VARCHAR(20),
    time_from       TIME,
    time_to         TIME,
    rule_type       VARCHAR(20),
    fee_per_hour    DECIMAL(5,2),
    maxstay_min     INT,
    notes           TEXT
);

CREATE INDEX IF NOT EXISTS idx_pr_zone ON parking_rules(zone_id);

CREATE TABLE IF NOT EXISTS data_sources (
    id          SERIAL PRIMARY KEY,
    city        VARCHAR(100) NOT NULL,
    country     VARCHAR(2) DEFAULT 'DE',
    name        VARCHAR(200),
    url         TEXT,
    format      VARCHAR(20),
    layer       SMALLINT,
    last_fetch  TIMESTAMP,
    status      VARCHAR(20) DEFAULT 'active'
);
