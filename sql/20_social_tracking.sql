-- =====================================================================
-- 20_social_tracking.sql    social account and post tracking
--
-- Run order: 01 -> 02 -> 04 -> 05 -> 07 -> 10 -> 12 -> 17 -> 18 -> 19 -> 20
-- Runs AFTER 19_valorant_draft_support.sql; this social layer is separate
-- structurally but belongs after the complete UI schema.
-- =====================================================================

USE design_project_370;


-- =====================================================================
-- SECTION A: TABLES
-- =====================================================================

CREATE TABLE SocialAccount (
    social_account_id  INT          NOT NULL AUTO_INCREMENT
  , platform           ENUM('x','twitch','instagram','discord','tiktok','youtube') NOT NULL
  , handle             VARCHAR(100) NOT NULL  -- stored lowercase, without a leading @ (application normalizes)
  , platform_user_id   VARCHAR(64)  NULL      -- the platform's numeric/string id once resolved
  , profile_url        VARCHAR(255) NULL
  , display_name       VARCHAR(100) NULL
  , owner_type         ENUM('org','team','player','creator','sponsor','external') NOT NULL
  , org_id             INT          NULL
  , team_id            INT          NULL
  , player_id          INT          NULL
  , creator_id         INT          NULL
  , sponsor_id         INT          NULL
  , is_official        TINYINT(1)   NOT NULL DEFAULT 0  -- the organizer's own account(s)
  , is_active          TINYINT(1)   NOT NULL DEFAULT 1  -- collector skips inactive rows
  , added_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
  , PRIMARY KEY (social_account_id)
  , CONSTRAINT fk_socialaccount_org FOREIGN KEY (org_id)
        REFERENCES Organization (org_id)
  , CONSTRAINT fk_socialaccount_team FOREIGN KEY (team_id)
        REFERENCES Teams (team_id)
  , CONSTRAINT fk_socialaccount_player FOREIGN KEY (player_id)
        REFERENCES Players (player_id)
  , CONSTRAINT fk_socialaccount_creator FOREIGN KEY (creator_id)
        REFERENCES Creators (creator_id)
  , CONSTRAINT fk_socialaccount_sponsor FOREIGN KEY (sponsor_id)
        REFERENCES Sponsors (sponsor_id)
  , CONSTRAINT uq_socialaccount_handle UNIQUE (platform, handle)
  , CONSTRAINT uq_socialaccount_pid UNIQUE (platform, platform_user_id)
  , CONSTRAINT chk_socialaccount_handle CHECK (handle NOT LIKE '@%' AND handle NOT LIKE '%/%')
  , CONSTRAINT chk_socialaccount_owner CHECK (
        (owner_type = 'org'      AND org_id IS NOT NULL AND team_id IS NULL AND player_id IS NULL AND creator_id IS NULL AND sponsor_id IS NULL)
     OR (owner_type = 'team'     AND team_id IS NOT NULL AND org_id IS NULL AND player_id IS NULL AND creator_id IS NULL AND sponsor_id IS NULL)
     OR (owner_type = 'player'   AND player_id IS NOT NULL AND org_id IS NULL AND team_id IS NULL AND creator_id IS NULL AND sponsor_id IS NULL)
     OR (owner_type = 'creator'  AND creator_id IS NOT NULL AND org_id IS NULL AND team_id IS NULL AND player_id IS NULL AND sponsor_id IS NULL)
     OR (owner_type = 'sponsor'  AND sponsor_id IS NOT NULL AND org_id IS NULL AND team_id IS NULL AND player_id IS NULL AND creator_id IS NULL)
     OR (owner_type = 'external' AND org_id IS NULL AND team_id IS NULL AND player_id IS NULL AND creator_id IS NULL AND sponsor_id IS NULL))
);

INSERT INTO SocialAccount (
    platform
  , handle
  , platform_user_id
  , profile_url
  , display_name
  , owner_type
  , org_id
  , is_official
) VALUES (
    'x'
  , 'mtbtournaments'
  , NULL
  , 'https://x.com/MTBTournaments'
  , 'MTB Tournaments'
  , 'org'
  , (SELECT org_id FROM Organization WHERE org_name = 'MTB Events')
  , 1
);

INSERT INTO SocialAccount (
    platform
  , handle
  , platform_user_id
  , profile_url
  , display_name
  , owner_type
  , creator_id
)
SELECT
    'x'
  , LOWER(TRIM(LEADING '@' FROM SUBSTRING_INDEX(TRIM(TRAILING '/' FROM TRIM(cr.twitter)), '/', -1)))
  , NULL
  , cr.twitter
  , cr.display_name
  , 'creator'
  , cr.creator_id
FROM Creators cr
WHERE cr.twitter IS NOT NULL
  AND TRIM(cr.twitter) <> '';

INSERT INTO SocialAccount (
    platform
  , handle
  , platform_user_id
  , profile_url
  , display_name
  , owner_type
  , creator_id
)
SELECT
    'twitch'
  , LOWER(TRIM(LEADING '@' FROM SUBSTRING_INDEX(TRIM(TRAILING '/' FROM TRIM(cr.twitchlink)), '/', -1)))
  , NULL
  , cr.twitchlink
  , cr.display_name
  , 'creator'
  , cr.creator_id
FROM Creators cr
WHERE cr.twitchlink IS NOT NULL
  AND TRIM(cr.twitchlink) <> '';

INSERT INTO SocialAccount (
    platform
  , handle
  , platform_user_id
  , profile_url
  , display_name
  , owner_type
  , creator_id
)
SELECT
    'instagram'
  , LOWER(TRIM(LEADING '@' FROM SUBSTRING_INDEX(TRIM(TRAILING '/' FROM TRIM(cr.instagram)), '/', -1)))
  , NULL
  , cr.instagram
  , cr.display_name
  , 'creator'
  , cr.creator_id
FROM Creators cr
WHERE cr.instagram IS NOT NULL
  AND TRIM(cr.instagram) <> '';

CREATE TABLE TournamentSocialConfig (
    tournament_id    INT        NOT NULL
  , track_from       DATETIME   NOT NULL
  , track_until      DATETIME   NOT NULL
  , resnapshot_days  TINYINT    NOT NULL DEFAULT 7
  , is_active        TINYINT(1) NOT NULL DEFAULT 1
  , PRIMARY KEY (tournament_id)
  , CONSTRAINT fk_tsc_tournament FOREIGN KEY (tournament_id)
        REFERENCES Tournament (tournament_id) ON DELETE CASCADE
  , CONSTRAINT chk_tsc_resnapshot CHECK (resnapshot_days BETWEEN 1 AND 30)
  , CONSTRAINT chk_tsc_window CHECK (track_from < track_until)
);

CREATE TABLE TournamentHashtag (
    tournament_id  INT          NOT NULL
  , hashtag        VARCHAR(100) NOT NULL  -- lowercase, no leading #
  , PRIMARY KEY (tournament_id, hashtag)
  , CONSTRAINT fk_th_tournament FOREIGN KEY (tournament_id)
        REFERENCES Tournament (tournament_id) ON DELETE CASCADE
);

CREATE TABLE CollectorRun (
    collector_run_id   INT          NOT NULL AUTO_INCREMENT
  , started_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
  , finished_at        DATETIME     NULL
  , provider           ENUM('fixture','x_api') NOT NULL
  , job                ENUM('accounts','org_posts','participant_posts','mentions','conversation','resnapshot','all') NOT NULL
  , tournament_id      INT          NULL
  , status             ENUM('running','ok','partial','failed') NOT NULL DEFAULT 'running'
  , requests_made      INT          NOT NULL DEFAULT 0
  , post_reads         INT          NOT NULL DEFAULT 0
  , user_reads         INT          NOT NULL DEFAULT 0
  , owned_reads        INT          NOT NULL DEFAULT 0
  , est_cost_usd       DECIMAL(8,4) NOT NULL DEFAULT 0
  , posts_upserted     INT          NOT NULL DEFAULT 0
  , snapshots_written  INT          NOT NULL DEFAULT 0
  , error_text         TEXT         NULL
  , PRIMARY KEY (collector_run_id)
  , CONSTRAINT fk_run_tournament FOREIGN KEY (tournament_id)
        REFERENCES Tournament (tournament_id) ON DELETE SET NULL
);

CREATE TABLE SocialPost (
    social_post_id      INT          NOT NULL AUTO_INCREMENT
  , social_account_id   INT          NOT NULL
  , platform_post_id    VARCHAR(64)  NOT NULL
  , tournament_id       INT          NULL
  , attribution         ENUM('org','hashtag','mention','window','conversation','manual') NULL  -- why it is linked to the tournament; NULL = unattributed
  , post_type           ENUM('post','reply','repost','quote') NOT NULL DEFAULT 'post'
  , conversation_id     VARCHAR(64)  NULL
  , in_reply_to_post_id VARCHAR(64)  NULL
  , quoted_post_id      VARCHAR(64)  NULL
  , posted_at           DATETIME     NOT NULL
  , post_text           TEXT         NULL
  , url                 VARCHAR(255) NULL
  , lang                VARCHAR(8)   NULL
  , has_media           TINYINT(1)   NOT NULL DEFAULT 0
  , mentions_org        TINYINT(1)   NOT NULL DEFAULT 0
  , raw_payload         JSON         NULL
  , first_seen_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
  , PRIMARY KEY (social_post_id)
  , CONSTRAINT fk_socialpost_account FOREIGN KEY (social_account_id)
        REFERENCES SocialAccount (social_account_id) ON DELETE CASCADE
  , CONSTRAINT fk_socialpost_tournament FOREIGN KEY (tournament_id)
        REFERENCES Tournament (tournament_id) ON DELETE SET NULL
  , CONSTRAINT uq_socialpost_platform_id UNIQUE (social_account_id, platform_post_id)
  , INDEX idx_socialpost_tournament_time (tournament_id, posted_at)
);

CREATE TABLE PostMetricSnapshot (
    snapshot_id       INT          NOT NULL AUTO_INCREMENT
  , social_post_id    INT          NOT NULL
  , captured_at       DATETIME     NOT NULL
  , impressions       INT          NULL
  , likes             INT          NOT NULL DEFAULT 0
  , reposts           INT          NOT NULL DEFAULT 0
  , replies           INT          NOT NULL DEFAULT 0
  , quotes            INT          NOT NULL DEFAULT 0
  , bookmarks         INT          NOT NULL DEFAULT 0
  , url_clicks        INT          NULL  -- owner-only metric
  , profile_clicks    INT          NULL  -- owner-only metric
  , source            ENUM('public','owner','fixture') NOT NULL
  , collector_run_id  INT          NULL  -- create CollectorRun BEFORE this table
  , PRIMARY KEY (snapshot_id)
  , CONSTRAINT fk_psnap_post FOREIGN KEY (social_post_id)
        REFERENCES SocialPost (social_post_id) ON DELETE CASCADE
  , CONSTRAINT fk_psnap_run FOREIGN KEY (collector_run_id)
        REFERENCES CollectorRun (collector_run_id) ON DELETE SET NULL
  , CONSTRAINT uq_psnap_post_time UNIQUE (social_post_id, captured_at)
  , CONSTRAINT chk_psnap_nonneg CHECK (likes >= 0 AND reposts >= 0 AND replies >= 0 AND quotes >= 0 AND bookmarks >= 0)
);

CREATE TABLE AccountMetricSnapshot (
    snapshot_id        INT      NOT NULL AUTO_INCREMENT
  , social_account_id  INT      NOT NULL
  , captured_at        DATETIME NOT NULL
  , followers          INT      NOT NULL DEFAULT 0
  , following          INT      NOT NULL DEFAULT 0
  , post_count         INT      NOT NULL DEFAULT 0
  , listed             INT      NULL
  , collector_run_id   INT      NULL
  , PRIMARY KEY (snapshot_id)
  , CONSTRAINT fk_asnap_account FOREIGN KEY (social_account_id)
        REFERENCES SocialAccount (social_account_id) ON DELETE CASCADE
  , CONSTRAINT fk_asnap_run FOREIGN KEY (collector_run_id)
        REFERENCES CollectorRun (collector_run_id) ON DELETE SET NULL
  , CONSTRAINT uq_asnap_account_time UNIQUE (social_account_id, captured_at)
);

ALTER TABLE Deliverables
      ADD COLUMN social_post_id INT NULL
    , ADD CONSTRAINT fk_deliverables_post FOREIGN KEY (social_post_id)
          REFERENCES SocialPost (social_post_id) ON DELETE SET NULL;

-- ON DELETE SET NULL bypasses triggers, so a deleted tournament can leave attribution set on an orphaned post; the views tolerate it.
DROP TRIGGER IF EXISTS trg_socialpost_attribution_ins;
DROP TRIGGER IF EXISTS trg_socialpost_attribution_upd;
DROP TRIGGER IF EXISTS trg_psnap_immutable_upd;
DROP TRIGGER IF EXISTS trg_asnap_immutable_upd;

DELIMITER $$

CREATE TRIGGER trg_socialpost_attribution_ins
BEFORE INSERT ON SocialPost FOR EACH ROW
BEGIN
    IF (NEW.tournament_id IS NULL) <> (NEW.attribution IS NULL) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'attribution and tournament_id must be set together';
    END IF;
END$$

CREATE TRIGGER trg_socialpost_attribution_upd
BEFORE UPDATE ON SocialPost FOR EACH ROW
BEGIN
    IF (NEW.tournament_id IS NULL) <> (NEW.attribution IS NULL) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'attribution and tournament_id must be set together';
    END IF;
END$$

CREATE TRIGGER trg_psnap_immutable_upd
BEFORE UPDATE ON PostMetricSnapshot FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'metric snapshots are append-only: insert a new row instead';
END$$

CREATE TRIGGER trg_asnap_immutable_upd
BEFORE UPDATE ON AccountMetricSnapshot FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'metric snapshots are append-only: insert a new row instead';
END$$

DELIMITER ;

CREATE ROLE IF NOT EXISTS 'role_collector';
GRANT SELECT ON design_project_370.SocialAccount           TO 'role_collector';
GRANT SELECT ON design_project_370.TournamentSocialConfig  TO 'role_collector';
GRANT SELECT ON design_project_370.TournamentHashtag       TO 'role_collector';
GRANT SELECT ON design_project_370.Tournament              TO 'role_collector';
GRANT SELECT ON design_project_370.Registration            TO 'role_collector';
GRANT SELECT ON design_project_370.Competitor              TO 'role_collector';
GRANT SELECT ON design_project_370.Roster                  TO 'role_collector';
GRANT SELECT ON design_project_370.Teams                   TO 'role_collector';
GRANT SELECT ON design_project_370.Players                 TO 'role_collector';
GRANT UPDATE (platform_user_id, display_name) ON design_project_370.SocialAccount TO 'role_collector';
GRANT INSERT ON design_project_370.SocialAccount TO 'role_collector'; -- external accounts discovered in replies/quotes
GRANT SELECT, INSERT ON design_project_370.SocialPost TO 'role_collector';
GRANT UPDATE (tournament_id, attribution, url, post_text, raw_payload, has_media, mentions_org) ON design_project_370.SocialPost TO 'role_collector';
GRANT INSERT ON design_project_370.PostMetricSnapshot TO 'role_collector'; -- no UPDATE/DELETE: append-only by grant and by trigger
GRANT INSERT ON design_project_370.AccountMetricSnapshot TO 'role_collector';
GRANT SELECT, INSERT ON design_project_370.CollectorRun TO 'role_collector';
GRANT UPDATE (finished_at, status, requests_made, post_reads, user_reads, owned_reads, est_cost_usd, posts_upserted, snapshots_written, error_text) ON design_project_370.CollectorRun TO 'role_collector';


-- =====================================================================
-- SECTION B: VIEWS
-- =====================================================================

CREATE OR REPLACE VIEW v_admin_post_latest AS
SELECT
    sp.social_post_id
  , sp.social_account_id
  , sa.platform
  , sa.handle
  , sa.owner_type
  , COALESCE(o.org_name, tm.team_name, pl.display_name, pl.ign, cr.display_name,
             spon.company_name, sa.display_name, sa.handle) AS owner_name
  , sp.tournament_id
  , sp.attribution
  , sp.post_type
  , sp.posted_at
  , sp.url
  , sp.post_text AS post_text
  , latest.captured_at AS latest_at
  , latest.impressions
  , latest.likes
  , latest.reposts
  , latest.replies
  , latest.quotes
  , latest.bookmarks
  , latest.url_clicks
  , latest.profile_clicks
  , latest.likes + latest.reposts + latest.replies + latest.quotes + latest.bookmarks AS engagements
  , first_snap.captured_at AS first_at
  , first_snap.impressions AS first_impressions
  , first_snap.likes + first_snap.reposts + first_snap.replies
    + first_snap.quotes + first_snap.bookmarks AS first_engagements
  , latest.impressions - first_snap.impressions AS impressions_delta
  , (latest.likes + latest.reposts + latest.replies + latest.quotes + latest.bookmarks)
    - (first_snap.likes + first_snap.reposts + first_snap.replies
       + first_snap.quotes + first_snap.bookmarks) AS engagements_delta
  , COALESCE(sc.snapshot_count, 0) AS snapshot_count
FROM SocialPost sp
JOIN SocialAccount sa ON sa.social_account_id = sp.social_account_id
LEFT JOIN Organization o ON o.org_id = sa.org_id
LEFT JOIN Teams tm       ON tm.team_id = sa.team_id
LEFT JOIN Players pl     ON pl.player_id = sa.player_id
LEFT JOIN Creators cr    ON cr.creator_id = sa.creator_id
LEFT JOIN Sponsors spon  ON spon.sponsor_id = sa.sponsor_id
LEFT JOIN (
    SELECT ranked.*
    FROM (
        SELECT
            pms.*
          , ROW_NUMBER() OVER (PARTITION BY pms.social_post_id
                               ORDER BY pms.captured_at DESC) AS rn
        FROM PostMetricSnapshot pms
    ) ranked
    WHERE ranked.rn = 1
) latest ON latest.social_post_id = sp.social_post_id
LEFT JOIN (
    SELECT ranked.*
    FROM (
        SELECT
            pms.*
          , ROW_NUMBER() OVER (PARTITION BY pms.social_post_id
                               ORDER BY pms.captured_at ASC) AS rn
        FROM PostMetricSnapshot pms
    ) ranked
    WHERE ranked.rn = 1
) first_snap ON first_snap.social_post_id = sp.social_post_id
LEFT JOIN (
    SELECT
        social_post_id
      , COUNT(*) AS snapshot_count
    FROM PostMetricSnapshot
    GROUP BY social_post_id
) sc ON sc.social_post_id = sp.social_post_id;

CREATE OR REPLACE VIEW v_admin_social_summary AS
SELECT
    t.tournament_id
  , t.name AS tournament
  , tsc.track_from
  , tsc.track_until
  , tsc.is_active
  , (SELECT COUNT(*)
     FROM v_admin_post_latest vpl
     WHERE vpl.tournament_id = t.tournament_id) AS posts_total
  , (SELECT COUNT(*)
     FROM v_admin_post_latest vpl
     WHERE vpl.tournament_id = t.tournament_id
       AND vpl.owner_type = 'org') AS posts_org
  , (SELECT COUNT(*)
     FROM v_admin_post_latest vpl
     WHERE vpl.tournament_id = t.tournament_id
       AND vpl.owner_type = 'player') AS posts_player
  , (SELECT COUNT(*)
     FROM v_admin_post_latest vpl
     WHERE vpl.tournament_id = t.tournament_id
       AND vpl.owner_type = 'external') AS posts_external
  , (SELECT COUNT(*)
     FROM v_admin_post_latest vpl
     WHERE vpl.tournament_id = t.tournament_id
       AND vpl.attribution IN ('hashtag','mention')) AS posts_tagged
  , (SELECT COUNT(*)
     FROM v_admin_post_latest vpl
     WHERE vpl.tournament_id = t.tournament_id
       AND vpl.attribution = 'window') AS posts_window
  , (SELECT COUNT(*)
     FROM v_admin_post_latest vpl
     WHERE vpl.tournament_id = t.tournament_id
       AND vpl.attribution = 'conversation') AS posts_conversation
  , COALESCE((SELECT SUM(vpl.impressions)
              FROM v_admin_post_latest vpl
              WHERE vpl.tournament_id = t.tournament_id), 0) AS impressions_total
  , COALESCE((SELECT SUM(vpl.engagements)
              FROM v_admin_post_latest vpl
              WHERE vpl.tournament_id = t.tournament_id), 0) AS engagements_total
  , (SELECT ams.followers
     FROM AccountMetricSnapshot ams
     JOIN SocialAccount sa
       ON sa.social_account_id = ams.social_account_id
     WHERE sa.owner_type   = 'org'
       AND sa.org_id       = t.org_id
       AND sa.platform     = 'x'
       AND sa.is_official  = 1
       AND ams.captured_at BETWEEN tsc.track_from AND tsc.track_until
     ORDER BY ams.captured_at ASC
     LIMIT 1) AS followers_first
  , (SELECT ams.followers
     FROM AccountMetricSnapshot ams
     JOIN SocialAccount sa
       ON sa.social_account_id = ams.social_account_id
     WHERE sa.owner_type   = 'org'
       AND sa.org_id       = t.org_id
       AND sa.platform     = 'x'
       AND sa.is_official  = 1
       AND ams.captured_at BETWEEN tsc.track_from AND tsc.track_until
     ORDER BY ams.captured_at DESC
     LIMIT 1) AS followers_latest
  , (SELECT ams.followers
     FROM AccountMetricSnapshot ams
     JOIN SocialAccount sa
       ON sa.social_account_id = ams.social_account_id
     WHERE sa.owner_type   = 'org'
       AND sa.org_id       = t.org_id
       AND sa.platform     = 'x'
       AND sa.is_official  = 1
       AND ams.captured_at BETWEEN tsc.track_from AND tsc.track_until
     ORDER BY ams.captured_at DESC
     LIMIT 1)
    - (SELECT ams.followers
       FROM AccountMetricSnapshot ams
       JOIN SocialAccount sa
         ON sa.social_account_id = ams.social_account_id
       WHERE sa.owner_type   = 'org'
         AND sa.org_id       = t.org_id
         AND sa.platform     = 'x'
         AND sa.is_official  = 1
         AND ams.captured_at BETWEEN tsc.track_from AND tsc.track_until
       ORDER BY ams.captured_at ASC
       LIMIT 1) AS followers_delta
  , COALESCE((SELECT SUM(cr.est_cost_usd)
              FROM CollectorRun cr
              WHERE cr.tournament_id = t.tournament_id), 0) AS est_cost_usd
  , (SELECT MAX(cr.finished_at)
     FROM CollectorRun cr
     WHERE cr.tournament_id = t.tournament_id) AS last_collected_at
FROM TournamentSocialConfig tsc
JOIN Tournament t ON t.tournament_id = tsc.tournament_id;

CREATE OR REPLACE VIEW v_admin_social_leaderboard AS
SELECT
    vpl.tournament_id
  , sa.social_account_id
  , sa.platform
  , sa.handle
  , sa.owner_type
  , COALESCE(o.org_name, tm_owner.team_name, pl.display_name, pl.ign, cr.display_name,
             spon.company_name, sa.display_name, sa.handle) AS owner_name
  , CASE WHEN sa.owner_type = 'player' THEN (
        SELECT MIN(tm_player.team_name)
        FROM Roster r
        JOIN Teams tm_player
          ON tm_player.team_id = r.team_id
        JOIN Competitor c
          ON c.team_id = tm_player.team_id
        JOIN Registration reg
          ON reg.competitor_id = c.competitor_id
        WHERE r.player_id = sa.player_id
          AND reg.tournament_id = vpl.tournament_id
    ) ELSE NULL END AS team_name
  , COUNT(*) AS posts
  , COALESCE(SUM(vpl.impressions), 0) AS impressions
  , COALESCE(SUM(vpl.engagements), 0) AS engagements
  , CAST(COALESCE(SUM(vpl.engagements), 0) / NULLIF(SUM(vpl.impressions), 0) AS DECIMAL(6,4)) AS engagement_rate
  , SUM(CASE WHEN vpl.attribution IN ('hashtag','mention') THEN 1 ELSE 0 END) AS tagged_posts
  , SUM(CASE WHEN vpl.attribution = 'window' THEN 1 ELSE 0 END) AS window_posts
  , MAX(vpl.posted_at) AS last_post_at
FROM v_admin_post_latest vpl
JOIN SocialAccount sa
  ON sa.social_account_id = vpl.social_account_id
LEFT JOIN Organization o ON o.org_id = sa.org_id
LEFT JOIN Teams tm_owner ON tm_owner.team_id = sa.team_id
LEFT JOIN Players pl     ON pl.player_id = sa.player_id
LEFT JOIN Creators cr    ON cr.creator_id = sa.creator_id
LEFT JOIN Sponsors spon  ON spon.sponsor_id = sa.sponsor_id
WHERE vpl.tournament_id IS NOT NULL
GROUP BY vpl.tournament_id, sa.social_account_id, sa.platform, sa.handle
       , sa.owner_type, sa.player_id, o.org_name, tm_owner.team_name
       , pl.display_name, pl.ign, cr.display_name, spon.company_name, sa.display_name;

CREATE OR REPLACE VIEW v_admin_collector_runs AS
SELECT
    cr.collector_run_id
  , cr.started_at
  , cr.finished_at
  , TIMESTAMPDIFF(SECOND, cr.started_at, cr.finished_at) AS duration_s
  , cr.provider
  , cr.job
  , cr.tournament_id
  , t.name AS tournament
  , cr.status
  , cr.requests_made
  , cr.post_reads
  , cr.user_reads
  , cr.owned_reads
  , cr.est_cost_usd
  , cr.posts_upserted
  , cr.snapshots_written
  , cr.error_text
FROM CollectorRun cr
LEFT JOIN Tournament t ON t.tournament_id = cr.tournament_id;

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
  , sa.handle AS x_handle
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
LEFT JOIN SocialAccount sa
  ON sa.platform    = 'x'
 AND sa.owner_type  = 'player'
 AND sa.player_id   = pl.player_id
WHERE c.competitor_type = 'team'
  AND (r.join_date IS NULL OR r.join_date <= t.end_date)
  AND (r.leave_date IS NULL OR r.leave_date >= t.start_date);


-- =====================================================================
-- VERIFY
-- =====================================================================
SELECT 'social tracking applied' AS status
     , (SELECT COUNT(*) FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME IN ('SocialAccount','TournamentSocialConfig'
                            ,'TournamentHashtag','SocialPost'
                            ,'PostMetricSnapshot','AccountMetricSnapshot'
                            ,'CollectorRun'))                                AS new_tables     -- expect 7
     , (SELECT COUNT(*) FROM information_schema.VIEWS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME IN ('v_admin_post_latest','v_admin_social_summary'
                            ,'v_admin_social_leaderboard'
                            ,'v_admin_collector_runs'))                      AS new_views      -- expect 4
     , (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
        WHERE CONSTRAINT_SCHEMA = DATABASE()
          AND CONSTRAINT_NAME = 'fk_deliverables_post')                       AS deliverable_fk -- expect 1
     , (SELECT COUNT(*) FROM SocialAccount WHERE is_official = 1)             AS official_accts -- expect 1
     , (SELECT COUNT(*) FROM SocialAccount WHERE owner_type = 'creator')      AS creator_accts  -- expect 3, derived from one non-empty twitchlink, one instagram, and one twitter seed column
     , (SELECT COUNT(*) FROM information_schema.TRIGGERS
        WHERE TRIGGER_SCHEMA = DATABASE()
          AND TRIGGER_NAME IN ('trg_psnap_immutable_upd'
                              ,'trg_asnap_immutable_upd'))                   AS snapshot_triggers    -- expect 2
     , (SELECT COUNT(*) FROM information_schema.TRIGGERS
        WHERE TRIGGER_SCHEMA = DATABASE()
          AND TRIGGER_NAME IN ('trg_socialpost_attribution_ins'
                              ,'trg_socialpost_attribution_upd'))            AS attribution_triggers -- expect 2
     , (SELECT COUNT(*) FROM mysql.user WHERE user = 'role_collector')        AS collector_role;      -- expect 1

GRANT SELECT ON design_project_370.v_admin_post_latest        TO 'role_admin';
GRANT SELECT ON design_project_370.v_admin_social_summary     TO 'role_admin';
GRANT SELECT ON design_project_370.v_admin_social_leaderboard TO 'role_admin';
GRANT SELECT ON design_project_370.v_admin_collector_runs     TO 'role_admin';
GRANT SELECT ON design_project_370.v_public_tournament_rosters TO 'role_audience';
