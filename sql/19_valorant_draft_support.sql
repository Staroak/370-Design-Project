-- =====================================================================
-- 19_valorant_draft_support.sql    Valorant draft and series support
--
-- Run order: 01 -> 02 -> 04 -> 05 -> 07 -> 10 -> 12 -> 17 -> 18 -> 19 -> 20
-- Runs AFTER 18_ui_seed_fill.sql; 18 owns the six-tournament UI seed set
-- that this file backfills with stages.
-- =====================================================================

USE design_project_370;


-- =====================================================================
-- SECTION A: DRAFT / SERIES TABLES
-- =====================================================================

CREATE TABLE RankTier (
    rank_tier_id  INT          NOT NULL AUTO_INCREMENT
  , game_id       INT          NOT NULL
  , tier_name     VARCHAR(50)  NOT NULL
  , tier_order    TINYINT      NOT NULL  -- 1 = highest
  , PRIMARY KEY (rank_tier_id)
  , CONSTRAINT fk_ranktier_game FOREIGN KEY (game_id)
        REFERENCES Game (game_id)
  , CONSTRAINT uq_ranktier_name UNIQUE (game_id, tier_name)
  , CONSTRAINT uq_ranktier_order UNIQUE (game_id, tier_order)
  , CONSTRAINT chk_ranktier_order CHECK (tier_order > 0)
);

INSERT INTO RankTier (
    game_id
  , tier_name
  , tier_order
) VALUES
    ((SELECT game_id FROM Game WHERE title = 'Valorant'), 'PRO',               1)
  , ((SELECT game_id FROM Game WHERE title = 'Valorant'), 'Immortal/Radiant', 2)
  , ((SELECT game_id FROM Game WHERE title = 'Valorant'), 'Ascendant',        3)
  , ((SELECT game_id FROM Game WHERE title = 'Valorant'), 'Diamond',          4)
  , ((SELECT game_id FROM Game WHERE title = 'Valorant'), 'Plat and Below',   5);

CREATE TABLE Stage (
    stage_id       INT                                NOT NULL AUTO_INCREMENT
  , tournament_id  INT                                NOT NULL
  , stage_no       TINYINT                            NOT NULL
  , name           VARCHAR(100)                       NOT NULL
  , kind           ENUM('group','bracket','lobby','series') NOT NULL
  , best_of        TINYINT                            NOT NULL DEFAULT 1
  , PRIMARY KEY (stage_id)
  , CONSTRAINT fk_stage_tournament FOREIGN KEY (tournament_id)
        REFERENCES Tournament (tournament_id) ON DELETE CASCADE
  , CONSTRAINT uq_stage_no UNIQUE (tournament_id, stage_no)
  , CONSTRAINT chk_stage_no CHECK (stage_no > 0)
  , CONSTRAINT chk_stage_bestof CHECK (best_of IN (1,3,5,7))
);

INSERT INTO Stage (
    tournament_id
  , stage_no
  , name
  , kind
  , best_of
)
SELECT
    t.tournament_id
  , 1
  , CASE t.tournament_id
        WHEN 1 THEN 'Bracket'
        WHEN 2 THEN 'Bracket'
        WHEN 3 THEN 'Lobbies'
        WHEN 4 THEN 'Series'
        WHEN 5 THEN 'Bracket'
        WHEN 6 THEN 'Bracket'
        ELSE 'Bracket'
    END
  , CASE t.tournament_id
        WHEN 1 THEN 'bracket'
        WHEN 2 THEN 'bracket'
        WHEN 3 THEN 'lobby'
        WHEN 4 THEN 'series'
        WHEN 5 THEN 'bracket'
        WHEN 6 THEN 'bracket'
        ELSE 'bracket'
    END
  , CASE t.tournament_id
        WHEN 4 THEN 3
        ELSE 1
    END
FROM Tournament t;

ALTER TABLE `Match`
      ADD COLUMN stage_id    INT NULL AFTER tournament_id
    , ADD COLUMN group_label VARCHAR(20) NULL AFTER bracket_slot; -- 'A', 'B', ... for group stages

UPDATE `Match` m
JOIN Stage s
  ON s.tournament_id = m.tournament_id
 AND s.stage_no      = 1
SET m.stage_id = s.stage_id;

ALTER TABLE `Match`
      MODIFY stage_id INT NOT NULL
    , ADD CONSTRAINT fk_match_stage FOREIGN KEY (stage_id)
          REFERENCES Stage (stage_id) ON DELETE CASCADE;

ALTER TABLE `Match`
    ADD CONSTRAINT uq_match_stage_bracket UNIQUE (tournament_id, stage_id, round, bracket_slot);

ALTER TABLE `Match`
    DROP INDEX uq_match_bracket;

DROP TRIGGER IF EXISTS trg_match_stage_ins;
DROP TRIGGER IF EXISTS trg_match_stage_upd;

DELIMITER $$

CREATE TRIGGER trg_match_stage_ins
BEFORE INSERT ON `Match` FOR EACH ROW
BEGIN
    IF EXISTS (
        SELECT 1
        FROM Stage s
        WHERE s.stage_id = NEW.stage_id
          AND s.tournament_id <> NEW.tournament_id
    ) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'match stage belongs to a different tournament';
    END IF;
END$$

CREATE TRIGGER trg_match_stage_upd
BEFORE UPDATE ON `Match` FOR EACH ROW
BEGIN
    IF EXISTS (
        SELECT 1
        FROM Stage s
        WHERE s.stage_id = NEW.stage_id
          AND s.tournament_id <> NEW.tournament_id
    ) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'match stage belongs to a different tournament';
    END IF;
END$$

DELIMITER ;

CREATE TABLE MatchMap (
    match_id  INT          NOT NULL
  , map_no    TINYINT      NOT NULL
  , map_name  VARCHAR(50)  NULL  -- e.g. 'Ascent'; unknown for imported sheets
  , PRIMARY KEY (match_id, map_no)
  , CONSTRAINT fk_matchmap_match FOREIGN KEY (match_id)
        REFERENCES `Match` (match_id) ON DELETE CASCADE
  , CONSTRAINT chk_matchmap_no CHECK (map_no > 0)
);

CREATE TABLE MatchMapScore (
    match_id       INT      NOT NULL
  , map_no         TINYINT  NOT NULL
  , competitor_id  INT  NOT NULL
  , rounds_won     INT  NOT NULL DEFAULT 0
  , PRIMARY KEY (match_id, map_no, competitor_id)
  , INDEX idx_mms_participant (match_id, competitor_id)
  , CONSTRAINT fk_mms_map FOREIGN KEY (match_id, map_no)
        REFERENCES MatchMap (match_id, map_no) ON DELETE CASCADE
  , CONSTRAINT fk_mms_participant FOREIGN KEY (match_id, competitor_id)
        REFERENCES MatchParticipant (match_id, competitor_id) ON DELETE CASCADE
  , CONSTRAINT chk_mms_rounds CHECK (rounds_won >= 0)
);

ALTER TABLE Teams
    ADD COLUMN logo_url VARCHAR(255) NULL;

ALTER TABLE Players
      ADD COLUMN display_name VARCHAR(100) NULL AFTER ign     -- public display name (e.g. 'KJtodo'); real_name stays private
    , ADD COLUMN tracker_url VARCHAR(255) NULL;

ALTER TABLE Roster
      ADD COLUMN rank_tier_id INT NULL
    , ADD CONSTRAINT fk_roster_ranktier FOREIGN KEY (rank_tier_id)
          REFERENCES RankTier (rank_tier_id);


-- =====================================================================
-- SECTION B: VIEWS
-- =====================================================================

CREATE OR REPLACE VIEW v_public_bracket AS
SELECT
    t.tournament_id
  , t.name AS tournament
  , m.match_id
  , m.round
  , m.bracket_slot
  , m.scheduled_time
  , m.final_score
  , (SELECT GROUP_CONCAT(COALESCE(tm2.team_name, pl2.ign, '(competitor not named)')
                         ORDER BY mp2.placement IS NULL, mp2.placement
                         SEPARATOR ' vs ')
     FROM MatchParticipant mp2
     JOIN Competitor c2    ON c2.competitor_id = mp2.competitor_id
     LEFT JOIN Teams tm2   ON tm2.team_id   = c2.team_id
     LEFT JOIN Players pl2 ON pl2.player_id = c2.player_id
     WHERE mp2.match_id = m.match_id)                        AS competitors
  , (SELECT COALESCE(tm3.team_name, pl3.ign)
     FROM MatchParticipant mp3
     JOIN Competitor c3    ON c3.competitor_id = mp3.competitor_id
     LEFT JOIN Teams tm3   ON tm3.team_id   = c3.team_id
     LEFT JOIN Players pl3 ON pl3.player_id = c3.player_id
     WHERE mp3.match_id = m.match_id
       AND mp3.placement = 1)                                AS winner
  , s.stage_no
  , s.name AS stage_name
  , s.kind AS stage_kind
  , s.best_of
  , m.group_label
FROM `Match` m
JOIN Tournament t ON t.tournament_id = m.tournament_id
JOIN Stage s      ON s.stage_id      = m.stage_id;

CREATE OR REPLACE VIEW v_public_series AS
SELECT
    t.tournament_id
  , t.name AS tournament
  , s.stage_no
  , s.name AS stage_name
  , s.kind AS stage_kind
  , m.group_label
  , m.match_id
  , m.round
  , m.bracket_slot
  , m.scheduled_time
  , mm.map_no
  , mm.map_name
  , c.competitor_id
  , COALESCE(tm.team_name, pl.ign, '(competitor not named)') AS competitor
  , mms.rounds_won
  , (SELECT COALESCE(SUM(mms2.rounds_won), 0)
     FROM MatchMapScore mms2
     WHERE mms2.match_id = mms.match_id
       AND mms2.map_no   = mms.map_no
       AND mms2.competitor_id <> mms.competitor_id) AS opponent_rounds
  , mms.rounds_won - (SELECT COALESCE(SUM(mms3.rounds_won), 0)
                      FROM MatchMapScore mms3
                      WHERE mms3.match_id = mms.match_id
                        AND mms3.map_no   = mms.map_no
                        AND mms3.competitor_id <> mms.competitor_id) AS round_diff
  , mms.rounds_won > (SELECT COALESCE(SUM(mms4.rounds_won), 0)
                      FROM MatchMapScore mms4
                      WHERE mms4.match_id = mms.match_id
                        AND mms4.map_no   = mms.map_no
                        AND mms4.competitor_id <> mms.competitor_id) AS map_won
FROM MatchMapScore mms
JOIN MatchMap mm
  ON mm.match_id = mms.match_id
 AND mm.map_no   = mms.map_no
JOIN `Match` m     ON m.match_id       = mm.match_id
JOIN Tournament t  ON t.tournament_id  = m.tournament_id
JOIN Stage s       ON s.stage_id       = m.stage_id
JOIN Competitor c  ON c.competitor_id  = mms.competitor_id
LEFT JOIN Teams tm ON tm.team_id       = c.team_id
LEFT JOIN Players pl ON pl.player_id   = c.player_id;

CREATE OR REPLACE VIEW v_public_group_standings AS
SELECT
    g.tournament_id
  , g.tournament
  , g.stage_no
  , g.stage_name
  , g.group_label
  , g.competitor_id
  , g.competitor_type
  , g.competitor
  , g.played
  , g.wins
  , g.losses
  , g.maps_won
  , g.rounds_for
  , g.rounds_against
  , g.rounds_for - g.rounds_against AS round_diff
  , ROW_NUMBER() OVER (
        PARTITION BY g.tournament_id, g.stage_id, g.group_label
        ORDER BY g.wins DESC
               , g.rounds_for - g.rounds_against DESC
               , g.rounds_for DESC
               , g.competitor ASC) AS standing
FROM (
    SELECT
        t.tournament_id
      , t.name AS tournament
      , s.stage_id
      , s.stage_no
      , s.name AS stage_name
      , m.group_label
      , c.competitor_id
      , c.competitor_type
      , COALESCE(tm.team_name, pl.ign, '(competitor not named)') AS competitor
      , COUNT(DISTINCT m.match_id) AS played
      , SUM(CASE WHEN mp.placement = 1 THEN 1 ELSE 0 END) AS wins
      , SUM(CASE WHEN mp.placement IS NOT NULL AND mp.placement <> 1 THEN 1 ELSE 0 END) AS losses
      , COALESCE(SUM(mp.points), 0) AS maps_won
      , COALESCE(SUM(
            (SELECT COALESCE(SUM(mms.rounds_won), 0)
             FROM MatchMap mm
             JOIN MatchMapScore mms
               ON mms.match_id = mm.match_id
              AND mms.map_no   = mm.map_no
             WHERE mm.match_id = m.match_id
               AND mms.competitor_id = mp.competitor_id)
        ), 0) AS rounds_for
      , COALESCE(SUM(
            (SELECT COALESCE(SUM(mms_opp.rounds_won), 0)
             FROM MatchMap mm_opp
             JOIN MatchMapScore mms_opp
               ON mms_opp.match_id = mm_opp.match_id
              AND mms_opp.map_no   = mm_opp.map_no
             WHERE mm_opp.match_id = m.match_id
               AND mms_opp.competitor_id <> mp.competitor_id)
        ), 0) AS rounds_against
    FROM MatchParticipant mp
    JOIN `Match` m       ON m.match_id       = mp.match_id
    JOIN Stage s         ON s.stage_id       = m.stage_id
    JOIN Tournament t    ON t.tournament_id  = m.tournament_id
    JOIN Competitor c    ON c.competitor_id  = mp.competitor_id
    LEFT JOIN Teams tm   ON tm.team_id       = c.team_id
    LEFT JOIN Players pl ON pl.player_id     = c.player_id
    WHERE s.kind = 'group'
    GROUP BY t.tournament_id, t.name, s.stage_id, s.stage_no, s.name
           , m.group_label, c.competitor_id, c.competitor_type
           , tm.team_name, pl.ign
) g;

CREATE OR REPLACE VIEW v_draft_tier_violations AS
SELECT
    tm.team_id
  , tm.team_name
  , 'duplicate tier' AS issue
  , rt.tier_name
  , COUNT(*) AS player_count
FROM Roster r
JOIN Teams tm     ON tm.team_id       = r.team_id
JOIN RankTier rt  ON rt.rank_tier_id  = r.rank_tier_id
GROUP BY tm.team_id, tm.team_name, rt.rank_tier_id, rt.tier_name
HAVING COUNT(*) > 1
UNION ALL
SELECT
    tm.team_id
  , tm.team_name
  , 'missing tier' AS issue
  , NULL AS tier_name
  , COUNT(*) AS player_count
FROM Roster r
JOIN Teams tm ON tm.team_id = r.team_id
WHERE r.rank_tier_id IS NULL
  AND EXISTS (
      SELECT 1
      FROM Roster r2
      WHERE r2.team_id = r.team_id
        AND r2.rank_tier_id IS NOT NULL
  )
GROUP BY tm.team_id, tm.team_name;

CREATE OR REPLACE VIEW v_map_integrity AS
WITH map_score_counts AS (
    SELECT
        mm.match_id
      , mm.map_no
      , COUNT(mms.competitor_id) AS score_count
    FROM MatchMap mm
    LEFT JOIN MatchMapScore mms
      ON mms.match_id = mm.match_id
     AND mms.map_no   = mm.map_no
    GROUP BY mm.match_id, mm.map_no
),
map_ties AS (
    SELECT DISTINCT
        mms1.match_id
      , mms1.map_no
    FROM MatchMapScore mms1
    JOIN MatchMapScore mms2
      ON mms2.match_id       = mms1.match_id
     AND mms2.map_no         = mms1.map_no
     AND mms2.competitor_id  > mms1.competitor_id
     AND mms2.rounds_won     = mms1.rounds_won
),
map_wins AS (
    SELECT
        mms.match_id
      , mms.competitor_id
      , COUNT(*) AS maps_won
    FROM MatchMapScore mms
    JOIN map_score_counts msc
      ON msc.match_id = mms.match_id
     AND msc.map_no   = mms.map_no
    WHERE msc.score_count >= 2
      AND mms.rounds_won > ALL (
          SELECT mms_opp.rounds_won
          FROM MatchMapScore mms_opp
          WHERE mms_opp.match_id = mms.match_id
            AND mms_opp.map_no   = mms.map_no
            AND mms_opp.competitor_id <> mms.competitor_id
      )
    GROUP BY mms.match_id, mms.competitor_id
),
match_rollup AS (
    SELECT
        t.tournament_id
      , t.name AS tournament
      , m.match_id
      , s.name AS stage_name
      , s.best_of
      , COUNT(DISTINCT mm.map_no) AS maps_played
      , MAX(CASE WHEN mt.map_no IS NOT NULL THEN 1 ELSE 0 END) AS has_tie
      , MAX(CASE WHEN msc.score_count <> 2 THEN 1 ELSE 0 END) AS has_bad_score_count
      , MAX(CASE WHEN mp.placement = 1 THEN 1 ELSE 0 END) AS has_winner
      , COALESCE(MAX(CASE WHEN mp.placement = 1 THEN mw.maps_won END), 0) AS winner_maps
      , COALESCE(MAX(mw.maps_won), 0) AS max_maps_won
    FROM MatchMap mm
    JOIN `Match` m
      ON m.match_id = mm.match_id
    JOIN Tournament t
      ON t.tournament_id = m.tournament_id
    JOIN Stage s
      ON s.stage_id = m.stage_id
    LEFT JOIN map_score_counts msc
      ON msc.match_id = mm.match_id
     AND msc.map_no   = mm.map_no
    LEFT JOIN map_ties mt
      ON mt.match_id = mm.match_id
     AND mt.map_no   = mm.map_no
    LEFT JOIN MatchParticipant mp
      ON mp.match_id = m.match_id
    LEFT JOIN map_wins mw
      ON mw.match_id       = mp.match_id
     AND mw.competitor_id  = mp.competitor_id
    GROUP BY t.tournament_id, t.name, m.match_id, s.name, s.best_of
)
SELECT
    mr.tournament_id
  , mr.tournament
  , mr.match_id
  , mr.stage_name
  , mr.best_of
  , mr.maps_played
  , 'map with a tie' AS issue
FROM match_rollup mr
WHERE mr.has_tie = 1
UNION ALL
SELECT
    mr.tournament_id
  , mr.tournament
  , mr.match_id
  , mr.stage_name
  , mr.best_of
  , mr.maps_played
  , 'map without exactly 2 scores' AS issue
FROM match_rollup mr
WHERE mr.has_bad_score_count = 1
UNION ALL
SELECT
    mr.tournament_id
  , mr.tournament
  , mr.match_id
  , mr.stage_name
  , mr.best_of
  , mr.maps_played
  , 'more maps than best_of' AS issue
FROM match_rollup mr
WHERE mr.maps_played > mr.best_of
UNION ALL
SELECT
    mr.tournament_id
  , mr.tournament
  , mr.match_id
  , mr.stage_name
  , mr.best_of
  , mr.maps_played
  , 'series result disagrees with maps' AS issue
FROM match_rollup mr
WHERE mr.has_winner = 1
  AND mr.winner_maps < mr.max_maps_won
UNION ALL
SELECT
    mr.tournament_id
  , mr.tournament
  , mr.match_id
  , mr.stage_name
  , mr.best_of
  , mr.maps_played
  , 'series settled without a majority' AS issue
FROM match_rollup mr
WHERE mr.has_winner = 1
  AND mr.winner_maps * 2 <= mr.best_of
  AND mr.maps_played < mr.best_of;

CREATE OR REPLACE VIEW v_public_tournament_rosters AS
SELECT
    t.tournament_id
  , t.name AS tournament
  , tm.team_id
  , tm.team_name
  , tm.logo_url
  , r_seed.seed
  , r.jersey_number
  , r.rank_tier_id
  , rt.tier_name
  , rt.tier_order
  , pl.player_id
  , COALESCE(pl.display_name, pl.ign) AS player
  , pl.ign
  , pl.tracker_url
FROM Registration r_seed
JOIN Tournament t
  ON t.tournament_id = r_seed.tournament_id
JOIN Competitor c
  ON c.competitor_id = r_seed.competitor_id
JOIN Teams tm
  ON tm.team_id = c.team_id
JOIN Roster r
  ON r.team_id = tm.team_id
JOIN Players pl
  ON pl.player_id = r.player_id
LEFT JOIN RankTier rt
  ON rt.rank_tier_id = r.rank_tier_id
WHERE c.competitor_type = 'team'
  AND (r.join_date IS NULL OR r.join_date <= t.end_date)
  AND (r.leave_date IS NULL OR r.leave_date >= t.start_date);


-- =====================================================================
-- SECTION C: PROCEDURE
-- =====================================================================

DROP PROCEDURE IF EXISTS sp_record_map_score;
DROP PROCEDURE IF EXISTS sp_assert;

DELIMITER $$

CREATE PROCEDURE sp_assert (
      IN p_ok       BOOLEAN
    , IN p_message  VARCHAR(255)
)
BEGIN
    IF COALESCE(p_ok, FALSE) = FALSE THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = p_message;
    END IF;
END$$

CREATE PROCEDURE sp_record_map_score (
      IN p_match_id       INT
    , IN p_map_no         TINYINT
    , IN p_competitor_id  INT
    , IN p_rounds_won     INT
)
BEGIN
    DECLARE v_tournament_id         INT DEFAULT NULL;
    DECLARE v_stage_id              INT DEFAULT NULL;
    DECLARE v_needed                INT DEFAULT NULL;
    DECLARE v_winner_competitor_id  INT DEFAULT NULL;
    DECLARE v_winner_points         INT DEFAULT NULL;
    DECLARE v_runner_up_points      INT DEFAULT 0;
    DECLARE v_done                  BOOLEAN DEFAULT FALSE;
    DECLARE v_ranked_competitor_id  INT DEFAULT NULL;
    DECLARE v_next_placement        INT DEFAULT 2;

    DECLARE placement_cursor CURSOR FOR
        SELECT mp.competitor_id
        FROM MatchParticipant mp
        WHERE mp.match_id = p_match_id
          AND mp.competitor_id <> v_winner_competitor_id
        ORDER BY mp.points DESC, mp.competitor_id;

    DECLARE CONTINUE HANDLER FOR NOT FOUND
        SET v_done = TRUE;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT m.tournament_id, m.stage_id
      INTO v_tournament_id, v_stage_id
    FROM `Match` m
    WHERE m.match_id = p_match_id
    FOR UPDATE;

    IF v_tournament_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'unknown match';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM MatchParticipant mp
        WHERE mp.match_id      = p_match_id
          AND mp.competitor_id = p_competitor_id
    ) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'competitor is not a participant of this match';
    END IF;

    IF p_rounds_won < 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'rounds_won must be >= 0';
    END IF;

    INSERT INTO MatchMap (
        match_id
      , map_no
    ) VALUES (
        p_match_id
      , p_map_no
    )
    ON DUPLICATE KEY UPDATE map_no = map_no;

    INSERT INTO MatchMapScore (
        match_id
      , map_no
      , competitor_id
      , rounds_won
    ) VALUES (
        p_match_id
      , p_map_no
      , p_competitor_id
      , p_rounds_won
    )
    ON DUPLICATE KEY UPDATE rounds_won = VALUES(rounds_won);

    UPDATE MatchParticipant mp
    LEFT JOIN (
        SELECT mw.competitor_id, COUNT(*) AS maps_won
        FROM (
            SELECT mms.match_id, mms.map_no, mms.competitor_id
            FROM MatchMap mm
            JOIN MatchMapScore mms
              ON mms.match_id = mm.match_id
             AND mms.map_no   = mm.map_no
            WHERE mm.match_id = p_match_id
              AND (SELECT COUNT(*)
                   FROM MatchMapScore scored
                   WHERE scored.match_id = mm.match_id
                     AND scored.map_no   = mm.map_no) >= 2
              AND mms.rounds_won > ALL (
                  SELECT mms2.rounds_won
                  FROM MatchMapScore mms2
                  WHERE mms2.match_id = mms.match_id
                    AND mms2.map_no   = mms.map_no
                    AND mms2.competitor_id <> mms.competitor_id
              )
        ) mw
        GROUP BY mw.competitor_id
    ) score ON score.competitor_id = mp.competitor_id
    SET mp.points = COALESCE(score.maps_won, 0)
    WHERE mp.match_id = p_match_id;

    SELECT CEIL(s.best_of / 2)
      INTO v_needed
    FROM Stage s
    WHERE s.stage_id = v_stage_id;

    SELECT mp.competitor_id, mp.points
      INTO v_winner_competitor_id, v_winner_points
    FROM MatchParticipant mp
    WHERE mp.match_id = p_match_id
      AND mp.points >= v_needed
    ORDER BY mp.points DESC, mp.competitor_id
    LIMIT 1;

    IF v_winner_competitor_id IS NOT NULL THEN
        UPDATE MatchParticipant
        SET placement = NULL
        WHERE match_id = p_match_id
          AND competitor_id <> v_winner_competitor_id;

        UPDATE MatchParticipant
        SET placement = 1
        WHERE match_id = p_match_id
          AND competitor_id = v_winner_competitor_id;

        SET v_done = FALSE;
        SET v_next_placement = 2;

        OPEN placement_cursor;

        placement_loop: LOOP
            FETCH placement_cursor INTO v_ranked_competitor_id;

            IF v_done THEN
                LEAVE placement_loop;
            END IF;

            UPDATE MatchParticipant
            SET placement = v_next_placement
            WHERE match_id = p_match_id
              AND competitor_id = v_ranked_competitor_id;

            SET v_next_placement = v_next_placement + 1;
        END LOOP;

        CLOSE placement_cursor;

        SELECT COALESCE(MAX(points), 0)
          INTO v_runner_up_points
        FROM MatchParticipant
        WHERE match_id = p_match_id
          AND competitor_id <> v_winner_competitor_id;

        UPDATE `Match`
        SET final_score = CONCAT(v_winner_points, '-', v_runner_up_points)
        WHERE match_id = p_match_id;
    ELSE
        UPDATE MatchParticipant
        SET placement = NULL
        WHERE match_id = p_match_id;

        UPDATE `Match`
        SET final_score = NULL
        WHERE match_id = p_match_id;
    END IF;

    COMMIT;
END$$

DELIMITER ;


-- =====================================================================
-- VERIFY
-- =====================================================================
SELECT 'valorant draft support applied' AS status
     , (SELECT COUNT(*) FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME IN ('RankTier','Stage','MatchMap','MatchMapScore'))  AS new_tables      -- expect 4
     , (SELECT COUNT(*) FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND ((TABLE_NAME = 'Match'   AND COLUMN_NAME IN ('stage_id','group_label'))
            OR (TABLE_NAME = 'Teams'   AND COLUMN_NAME = 'logo_url')
            OR (TABLE_NAME = 'Players' AND COLUMN_NAME IN ('display_name','tracker_url'))
            OR (TABLE_NAME = 'Roster'  AND COLUMN_NAME = 'rank_tier_id')))    AS new_columns     -- expect 6
     , (SELECT COUNT(*) FROM Stage)                                           AS stages          -- expect 6
     , (SELECT COUNT(*) FROM `Match` WHERE stage_id IS NOT NULL)              AS matches_staged  -- expect 21
     , (SELECT COUNT(*) FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME   = 'Match'
          AND INDEX_NAME   = 'uq_match_bracket')                              AS old_unique_gone -- expect 0
     , (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
        WHERE CONSTRAINT_SCHEMA = DATABASE()
          AND TABLE_NAME        = 'Match'
          AND CONSTRAINT_NAME   = 'uq_match_stage_bracket')                   AS new_unique      -- expect 1
     , (SELECT COUNT(*) FROM RankTier)                                        AS rank_tiers      -- expect 5
     , (SELECT COUNT(*) FROM information_schema.VIEWS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME IN ('v_public_series','v_public_group_standings'
                            ,'v_draft_tier_violations','v_map_integrity'
                            ,'v_public_tournament_rosters'))                 AS new_views       -- expect 5
     , (SELECT COUNT(*) FROM information_schema.ROUTINES
        WHERE ROUTINE_SCHEMA = DATABASE()
          AND ROUTINE_NAME IN ('sp_record_map_score','sp_assert'))            AS procs           -- expect 2
     , (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
        WHERE CONSTRAINT_SCHEMA = DATABASE()
          AND CONSTRAINT_NAME = 'fk_mms_participant')                         AS mms_fk;         -- expect 1

GRANT SELECT ON design_project_370.v_public_series          TO 'role_audience';
GRANT SELECT ON design_project_370.v_public_group_standings TO 'role_audience';
GRANT SELECT ON design_project_370.v_draft_tier_violations  TO 'role_staff';
GRANT SELECT ON design_project_370.v_map_integrity          TO 'role_staff';
GRANT SELECT ON design_project_370.v_public_tournament_rosters TO 'role_audience';
