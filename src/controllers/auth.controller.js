const asyncHandler = require('../utils/asyncHandler');
const { registerUser, loginUser, getCurrentUser } = require('../services/auth.service');

const register = asyncHandler(async (req, res) => {
  const result = await registerUser(req.body);
  res.status(201).json(result);
});

const login = asyncHandler(async (req, res) => {
  const result = await loginUser(req.body);
  res.status(200).json(result);
});

const me = asyncHandler(async (req, res) => {
  const user = await getCurrentUser(req.user.id);
  res.status(200).json({ user });
});

module.exports = {
  register,
  login,
  me,
};
