DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM parking_zones LIMIT 1) THEN
    RETURN;
  END IF;

  INSERT INTO parking_zones (source, layer, geom, geom_type, parking_type, fee, confidence, city, country)
  VALUES
    ('osm', 1, ST_SetSRID(ST_MakePoint(11.576124, 48.137154), 4326), 'point', 'official', FALSE, 90, 'München', 'DE'),
    ('osm', 1, ST_SetSRID(ST_MakePoint(8.682127, 50.110924), 4326), 'point', 'official', FALSE, 88, 'Frankfurt am Main', 'DE'),
    ('osm', 1, ST_SetSRID(ST_MakePoint(9.993682, 53.551086), 4326), 'point', 'official', FALSE, 85, 'Hamburg', 'DE');

  INSERT INTO parking_zones (source, layer, geom, geom_type, parking_type, fee, confidence, city, country)
  VALUES
    (
      'municipal',
      4,
      ST_SetSRID(
        ST_GeomFromText(
          'POLYGON((8.679 50.112, 8.688 50.112, 8.688 50.106, 8.679 50.106, 8.679 50.112))'
        ),
        4326
      ),
      'polygon',
      'official',
      FALSE,
      92,
      'Frankfurt am Main',
      'DE'
    );

  INSERT INTO parking_rules (zone_id, day_of_week, time_from, time_to, rule_type, fee_per_hour, maxstay_min, notes)
  SELECT
    id,
    'Mo-Fr',
    '09:00'::time,
    '19:00'::time,
    'paid',
    2.00,
    120,
    'Exemple: payant en journée, gratuit hors horaires'
  FROM parking_zones
  WHERE source = 'municipal' AND layer = 4
  ORDER BY id DESC
  LIMIT 1;
END
$$;
