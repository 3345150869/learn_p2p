var express = require("express");
var router = express.Router();
var config = require("../config/index");
const { isUserLoggedIn } = require("../middlewares/auth");

/* GET home page. */
router.get("/", function (req, res, next) {
  // 获取用户信息和token
  let userInfo = req.session.user || {};
  let token = req.session.token || '';
  
  // 渲染首页
  res.render('index', {
    title: 'P2P 通信',
    stunServers: config.stunServers,
    userInfo: userInfo,
    token: token
  });
});

router.get("/login", function (req, res, next) {
  // 如果用户已经登录，重定向到首页
  if (req.session.user) {
    return res.redirect("/");
  }
  res.render("login");
});

module.exports = router;
