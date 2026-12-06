import { cva } from "class-variance-authority";

export const buttonVariants = cva("uiButton", {
  variants: {
    variant: {
      primary: "uiButton--primary",
      secondary: "uiButton--secondary",
      ghost: "uiButton--ghost",
      danger: "uiButton--danger",
    },
    // The full pill is the prototype's shape for an action (issue #3913).
    shape: {
      default: "",
      pill: "uiButton--pill",
    },
    size: {
      default: "",
      large: "uiButton--large",
      icon: "uiButton--icon",
    },
  },
  defaultVariants: { variant: "primary", shape: "default", size: "default" },
});
