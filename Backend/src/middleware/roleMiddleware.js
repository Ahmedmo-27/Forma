// Usage: authorize("Owner", "Receptionist")
// Note: role names must match exactly what is stored in User.role
// The Owner is the highest tenant role and always passes.
const authorize = (...roles) => {
    return (req, res, next) => {
        if (req.user?.role === "Owner") return next();
        if (!roles.includes(req.user?.role)) {
            return res.status(403).json({
                message: `Access denied. Required: ${roles.join(" or ")}`
            });
        }
        next();
    };
};

module.exports = authorize;
