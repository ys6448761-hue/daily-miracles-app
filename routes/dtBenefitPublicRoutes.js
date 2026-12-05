/**
 * dtBenefitPublicRoutes.js — 소원패스 혜택 공개 API
 *
 * GET /api/dt/benefits/starlight
 *   city_code     (default: yeosu)
 *   location_group (hotel_vicinity | yeosu_city — 없으면 전체)
 *
 * 공개 정책:
 *   info_status=verified + affiliation_status=confirmed → 업체 카드·혜택 반환 (has_coupon=true)
 *   그 외 (미확정 제휴, 정보만 검증)   → 반환하지 않음 (카드·혜택 문구 모두 비공개)
 *   info_status 만으로는 제휴 확정으로 보지 않는다.
 *   SQL 조건 + 응답 직전 JS 가드 이중 적용 (filterConfirmedPartners).
 */

'use strict';

const express = require('express');
const router  = express.Router();
const db      = require('../database/db');
const { makeLogger } = require('../utils/logger');

const log = makeLogger('dtBenefitPublic');

// 공개 응답에는 제휴가 확정된 업체만 남긴다. info_status 만으로는 확정으로 보지 않는다.
function filterConfirmedPartners(rows) {
  return (rows || []).filter(r => r && r.affiliation_status === 'confirmed' && r.info_status !== 'unverified');
}

// GET /api/dt/benefits/starlight
router.get('/starlight', async (req, res) => {
  const { city_code = 'yeosu', location_group } = req.query;

  try {
    const params = [city_code];
    let groupFilter = '';
    if (location_group) {
      params.push(location_group);
      groupFilter = `AND p.location_group = $${params.length}`;
    }

    const { rows } = await db.query(
      `SELECT
         p.id,
         p.name,
         p.category,
         p.address,
         p.lat,
         p.lng,
         p.phone,
         p.location_group,
         p.is_night,
         p.affiliation_status,
         (p.affiliation_status = 'confirmed') AS has_coupon,
         p.naver_map_url,
         COALESCE(
           json_agg(
             json_build_object(
               'id',            b.id,
               'benefit_type',  b.benefit_type,
               'title',         b.title,
               'display_copy',  b.display_copy,
               'description',   b.description,
               'location_hint', b.location_hint
             ) ORDER BY b.created_at
           ) FILTER (WHERE b.id IS NOT NULL),
           '[]'
         ) AS benefits
       FROM dt_partners p
       LEFT JOIN dt_benefits b
              ON b.partner_id = p.id AND b.is_active = true
       WHERE p.city_code    = $1
         AND p.is_active    = true
         AND p.info_status  = 'verified'
         AND p.affiliation_status = 'confirmed'
         ${groupFilter}
       GROUP BY p.id
       ORDER BY p.name`,
      params
    );

    // 그룹별 분류 (제휴 확정 업체만 — SQL 조건과 별도로 응답 직전 한 번 더 거른다)
    const confirmed = filterConfirmedPartners(rows);
    const hotel_vicinity = confirmed.filter(r => r.location_group === 'hotel_vicinity');
    const yeosu_city     = confirmed.filter(r => r.location_group === 'yeosu_city');

    res.json({ hotel_vicinity, yeosu_city });
  } catch (err) {
    log.error('starlight benefits error:', err.message);
    res.status(500).json({ error: 'DB 오류가 발생했습니다' });
  }
});

module.exports = router;
module.exports.filterConfirmedPartners = filterConfirmedPartners;
