const jwt = require('jsonwebtoken');
const config = require('../config/index');
// 使用配置文件中的JWT密钥
const secretKey = config.jwtSecret;

// 页面白名单：无需登录即可访问的页面
const pageWhiteList = ['/login', '/register'];
// API白名单：无需认证即可访问的接口
const apiWhiteList = ['/auth/login', '/auth/register'];

/**
 * 创建JWT令牌
 * @param {Object} payload - 要编码到令牌中的数据
 * @returns {string} - JWT令牌
 */
function createJwtToken(payload) {
    return jwt.sign(payload, secretKey, { expiresIn: '1h' });
}

/**
 * 检查用户是否已登录
 * @param {string} username - 用户名
 * @returns {boolean} - 是否已登录
 */
function isUserLoggedIn(username) {
    return config.loggedInUsers.has(username);
}

/**
 * 设置用户登录状态
 * @param {string} username - 用户名
 * @param {Object} userInfo - 用户信息
 * @param {string} token - JWT令牌
 */
function setUserLoggedIn(username, userInfo, token) {
    config.loggedInUsers.set(username, { userInfo, token, loginTime: Date.now() });
}

/**
 * 清除用户登录状态
 * @param {string} username - 用户名
 */
function clearUserLoggedIn(username) {
    config.loggedInUsers.delete(username);
}

/**
 * 验证JWT令牌
 * @param {string} token - 要验证的JWT令牌
 * @returns {Object|null} - 解码后的令牌数据，如果验证失败则返回null
 */
function verifyJwtToken(token) {
    try {
        return jwt.verify(token, secretKey);
    } catch (error) {
        console.error('JWT验证失败:', error.message);
        return null;
    }
}

/**
 * API接口JWT鉴权中间件
 * 用于验证API请求的JWT令牌
 */
function apiJwtVerify(req, res, next) {
    // 检查是否在API白名单中
    if (apiWhiteList.includes(req.path)) {
        return next();
    }
    
    // 从Authorization头获取令牌
    const token = req.headers.authorization?.split(' ')[1];
    
    if (!token) {
        return res.status(401).send({
            code: 401,
            msg: '未提供认证令牌'
        });
    }
    
    // 验证令牌
    const decoded = verifyJwtToken(token);
    
    if (!decoded) {
        return res.status(401).send({
            code: 401,
            msg: '无效的认证令牌'
        });
    }
    
    // 将用户信息存储在请求对象中
    req.user = decoded;
    next();
}

/**
 * 页面会话鉴权中间件
 * 用于检查用户是否已登录
 */
function sessionAuth(req, res, next) {
    if (pageWhiteList.includes(req.path)) {
        // 当前路径在白名单中，继续执行下一个中间件
        return next();
    }
    
    if (req.session.user) {
        // 用户已登录，继续执行下一个中间件
        return next();
    }
    
    // 用户未登录，重定向到登录页
    res.redirect('/login');
}

/**
 * API会话鉴权中间件
 * 用于保护需要登录的API接口
 */
function apiSessionAuth(req, res, next) {
    if (apiWhiteList.includes(req.path)) {
        // 当前API在白名单中，继续执行下一个中间件
        return next();
    }
    
    if (req.session.user) {
        // 用户已登录，继续执行下一个中间件
        req.user = req.session.user;
        return next();
    }
    
    // 用户未登录，返回错误
    res.status(401).send({
        code: 401,
        msg: '请先登录'
    });
}

module.exports = {
    createJwtToken,
    verifyJwtToken,
    apiJwtVerify,
    sessionAuth,
    apiSessionAuth,
    isUserLoggedIn,
    setUserLoggedIn,
    clearUserLoggedIn
}