import React from 'react';
import { Dropdown } from 'primereact/dropdown';
import { InputText } from 'primereact/inputtext';
import { IconField } from 'primereact/iconfield';
import { InputIcon } from 'primereact/inputicon';
import { Tag } from 'primereact/tag';

export const AppointmentTableHeader = ({
  doctorFilter,
  staffOptions,
  staffMap,
  globalFilterValue,
  onDoctorFilterChange,
  onGlobalFilterChange
}) => {
  const getScopeLabel = () => {
    if (doctorFilter === '*') return 'All doctors';
    if (doctorFilter === 'self') return 'My Appointments';
    return staffMap.get(doctorFilter)?.name || 'Unknown';
  };

  return (
    <div className="flex flex-wrap gap-3 justify-between items-center">
      <span className="m-0 text-lg font-semibold">Appointments</span>

      <div className="flex items-center gap-3">
        <Dropdown
          value={doctorFilter}
          options={staffOptions}
          onChange={onDoctorFilterChange}
          className="w-64"
          placeholder="Filter by Doctor"
        />
        <Tag value={`Showing: ${getScopeLabel()}`} severity="info" />

        <IconField iconPosition="left">
          <InputIcon className="pi pi-search" />
          <InputText
            value={globalFilterValue}
            onChange={onGlobalFilterChange}
            placeholder="Search..."
          />
        </IconField>
      </div>
    </div>
  );
};
