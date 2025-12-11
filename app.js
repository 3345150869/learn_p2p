var createError = require("http-errors");
var express = require("express");
var path = require("path");
var cookieParser = require("cookie-parser");
var session = require("express-session");
var logger = require("morgan");

var { apiSessionAuth, apiJwtVerify, sessionAuth } = require("./middlewares/auth");

var pageRouter = require("./routes/index");
var usersRouter = require("./routes/users");
var authRouter = require("./routes/auth");

var app = express();

// view engine setup
app.set("views", path.join(__dirname, "views"));
app.set("view engine", "ejs");

app.use(logger("dev"));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());
// 配置 session 中间件
app.use(
  session({
    secret: "p2p-secret-key", // 用于签名会话 ID 的密钥
    resave: false, // 强制保存会话，即使未修改
    saveUninitialized: false, // 强制保存未初始化的会话
    cookie: {
      secure: false, // 仅在 HTTPS 下使用（开发环境设置为 false）
      maxAge: 1000 * 60 * 60 * 24, // 会话有效期为 24 小时
    },
  })
);
app.use(express.static(path.join(__dirname, "public")));

// 根路由
var RootRouter = express.Router();

// 接口相关路由
var ApiRouter = express.Router();

ApiRouter.use("/users", [apiSessionAuth, apiJwtVerify], usersRouter);
ApiRouter.use("/auth", authRouter);

// API 路由 - 添加 /api 前缀 (要放在页面路由之前，避免被sessionAuth中间件拦截)
RootRouter.use("/api", ApiRouter);

// 网站页面相关路由 - 添加会话鉴权中间件
RootRouter.use("/", sessionAuth, pageRouter);

app.use(RootRouter);

// catch 404 and forward to error handler
app.use(function (req, res, next) {
  next(createError(404));
});

// error handler
app.use(function (err, req, res, next) {
  // set locals, only providing error in development
  res.locals.message = err.message;
  res.locals.error = req.app.get("env") === "development" ? err : {};

  // render the error page
  res.status(err.status || 500);
  res.render("error");
});

module.exports = app;
