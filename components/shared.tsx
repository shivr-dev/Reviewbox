'use client';
import {tr,formatDate} from '@/lib/i18n';
import type { ReactNode } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Progress } from '@/components/ui/progress';
import { SUBJECTS } from '@/lib/model';
export function Choice({
  value,
  onChange,
  options,
  label,
  name,
  className,
  popupClassName,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  label?: string;
  name?: string;
  className?: string;
  popupClassName?: string;
}) {
  return (
    <Select
      value={value}
      onValueChange={(v) => v !== null && onChange(v)}
      name={name}
    >
      <SelectTrigger className={className ? 'choice '+className : 'choice'} aria-label={label ?? name}>
        <SelectValue>
          {options.find((o) => o.value === value)?.label ?? value}
        </SelectValue>
      </SelectTrigger>
      <SelectContent className={popupClassName} alignItemWithTrigger={!popupClassName}>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
export function SubjectChoice({
  value,
  onChange,
  all = false,
}: {
  value: string;
  onChange: (v: string) => void;
  all?: boolean;
}) {
  return (
    <Choice
      label={tr("common:选择学科")}
      value={value}
      onChange={onChange}
      options={[
        ...(all ? [{ value: 'all', label: tr("common:全部学科") }] : []),
        ...SUBJECTS.map((s) => ({ value: s.id, label: tr('subjects:'+s.name) })),
      ]}
    />
  );
}
export function Meter({
  value,
  color,
  label,
}: {
  value: number | null;
  color?: string;
  label?: string;
}) {
  return (
    <div className="meter">
      <Progress
        aria-hidden={label ? true : undefined}
        value={value === null ? 0 : Math.round(value * 100)}
        style={
          color
            ? ({ '--meter-color': color } as React.CSSProperties)
            : undefined
        }
      />
      <span
        title={
          label
            ? tr("common:学习状态依据跨天、不同题目的证据判断。条形仅表示内部估计，不是答对概率。")
            : undefined
        }
      >
        {label ?? (value === null ? '未评估' : Math.round(value * 100) + '%')}
      </span>
    </div>
  );
}
export function Empty({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-line" />
      <h3>{title}</h3>
      {children && <p className="muted">{children}</p>}
      {action}
    </div>
  );
}
export function Heading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        {description && <p className="muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}
export const dateLabel = (s: string | null) =>
  !s
    ? '尚未复习'
    : formatDate(s, {
        month: 'short',
        day: 'numeric',
      });
