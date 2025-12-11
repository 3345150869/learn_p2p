var express = require("express");
var router = express.Router();
var data = require("../config/data");
const { createJwtToken, apiSessionAuth, isUserLoggedIn, setUserLoggedIn, clearUserLoggedIn } = require("../middlewares/auth");

/**
 * 登录接口
 * POST /api/auth/login
 */
router.post("/login", function (req, res, next) {
  let { username, password } = req.body;

  // 验证请求参数
  if (!username || !password) {
    return res.status(400).send({
      code: 400,
      msg: "用户名和密码不能为空"
    });
  }

  // 查询用户
  let user = data.users.find(
    (item) => item.username === username && item.password === password
  );
  
  if (user) {
    // 检查用户是否已登录
    if (isUserLoggedIn(username)) {
      return res.status(401).send({
        code: 401,
        msg: "该用户已登录，请先退出登录后再尝试"
      });
    }
    
    // 登录成功，将会话信息存储到 session 中
    const userInfo = {
      id: user.id,
      username: user.username,
      avatar: user.avatar,
      sex: user.sex,
    };
    
    // 存储会话信息
    req.session.user = userInfo;
    
    // 生成 JWT 令牌
    const token = createJwtToken(userInfo);
    
    // 存储token到session
    req.session.token = token;
    
    // 设置用户登录状态
    setUserLoggedIn(username, userInfo, token);

    // 返回登录结果
    res.send({
      code: 200,
      msg: "登录成功",
      data: {
        user: userInfo,
        token: token
      }
    });
  } else {
    res.status(401).send({
      code: 401,
      msg: "用户名或密码错误"
    });
  }
});

/**
 * 注销接口
 * GET /auth/logout
 */
router.get("/logout", apiSessionAuth, function (req, res, next) {
  // 获取当前用户名
  const username = req.session.user?.username;
  
  // 销毁会话
  req.session.destroy(function (err) {
    if (err) {
      console.error("注销失败:", err);
      res.status(500).send({
        code: 500,
        msg: "注销失败"
      });
    } else {
      // 清除用户登录状态
      if (username) {
        clearUserLoggedIn(username);
      }
      
      // 清除 cookie
      res.clearCookie("connect.sid");
      res.send({
        code: 200,
        msg: "注销成功"
      });
    }
  });
});

module.exports = router;
