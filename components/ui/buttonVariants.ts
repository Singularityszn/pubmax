import { cva } from "class-variance-authority";

export const buttonVariants = cva("uiButton", {
  variants: {
    variant: {
      primary: "uiButton--primary",
      secondary: "uiButton--secondary",
      inverse: "uiButton--inverse",
      ghost: "uiButton--ghost",
      danger: "uiButton--danger",
    },
    size: {
      default: "",
      large: "uiButton--large",
      sm: "uiButton--small",
      icon: "uiButton--icon",
    },
    shape: {
      default: "",
      pill: "uiButton--pill",
    },
  },
  defaultVariants: { variant: "primary", size: "default", shape: "default" },
});
