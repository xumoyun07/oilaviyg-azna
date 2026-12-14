import React from 'react';
import {
  ArrowDownCircle,
  Banknote,
  BookOpen,
  Briefcase,
  Bus,
  Car,
  CircleDollarSign,
  Coffee,
  Coins,
  CreditCard,
  DollarSign,
  Fuel,
  Gift,
  GraduationCap,
  HeartPulse,
  Home,
  Landmark,
  MoreHorizontal,
  PiggyBank,
  Plane,
  PlusCircle,
  Receipt,
  Repeat,
  Shield,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Stethoscope,
  Tag,
  Target,
  Users,
  Utensils,
  Wallet,
  Wifi,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';

const ICON_MAP: Record<string, LucideIcon> = {
  ShoppingBag,
  ShoppingCart,
  Zap,
  Car,
  Bus,
  Fuel,
  Home,
  HeartPulse,
  Stethoscope,
  GraduationCap,
  BookOpen,
  Shirt,
  Utensils,
  Coffee,
  Wifi,
  Smartphone,
  Users,
  CreditCard,
  PiggyBank,
  MoreHorizontal,
  Wallet,
  Briefcase,
  Gift,
  ArrowDownCircle,
  PlusCircle,
  Tag,
  Target,
  Repeat,
  Shield,
  Wrench,
  Plane,
  DollarSign,
  CircleDollarSign,
  Coins,
  Banknote,
  Landmark,
  Receipt,
};

export interface CategoryIconProps {
  name?: string | null;
  size?: number;
  strokeWidth?: number;
  className?: string;
  style?: React.CSSProperties;
}

export function CategoryIcon({
  name,
  size = 18,
  strokeWidth = 1.75,
  className,
  style,
}: CategoryIconProps): React.ReactElement {
  const Icon = (name ? ICON_MAP[name] : undefined) ?? Tag;
  return (
    <Icon
      size={size}
      strokeWidth={strokeWidth}
      className={className}
      style={style}
      aria-hidden="true"
    />
  );
}
