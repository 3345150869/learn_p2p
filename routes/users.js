var express = require('express');
var router = express.Router();
var data = require('../config/data');
const { apiSessionAuth, apiJwtVerify } = require('../middlewares/auth');

/**
 * 用户列表接口
 * GET /users
 * 支持两种鉴权方式：Session 和 JWT
 */
router.get('/', [apiSessionAuth, apiJwtVerify], function(req, res, next) {
  // 从请求中获取用户信息（Session 或 JWT 解析的）
  const user = req.user || req.session.user;
  
  res.send({
    code: 200,
    msg: 'success',
    data: {
      users: data.users,
      currentUser: user
    }
  });
});

/**
 * 获取当前登录用户信息
 * GET /users/me
 */
router.get('/me', [apiSessionAuth, apiJwtVerify], function(req, res, next) {
  const user = req.user || req.session.user;
  
  res.send({
    code: 200,
    msg: 'success',
    data: user
  });
});

module.exports = router;
