
import printJS from 'print-js';
import { Dialog } from 'primereact/dialog';
import { DataTable, } from 'primereact/datatable';
import { Column } from 'primereact/column';
import { Button } from 'primereact/button';

const ViewAppointmentDialog = (
  { visible,
    header,
    onHide,
    draggable,
    setViewAppointmentDialogVisible,
    selectedAppointment
  }
) => {
  const dosageBodyTemplate = (rowData) => {
    if (Array.isArray(rowData.dosageTimes)) {
      return rowData?.dosageTimes.join(", ") || "No dosage times";
    }
    return rowData?.dosageTimes || "No dosage times";
  };


  const ProcedureBodyTemplate = (rowData) => {
    if (Array.isArray(rowData.comments)) {
      return rowData?.comments.join(", ") || "No commnents";
    }
    return rowData?.comments || "No comments";
  };

  const printRecipt = () => {
    printJS({
      printable: "recipt-content",
      type: "html",
      scanStyles: false,
      style: `
        #recipt-content {
          width: 68mm;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
          padding: 6px;
          margin:0;
          font-size: 14px; 
          line-height: 1.2; 
          border: 1px solid black;
        }
        hr {
          border: none;
          border-top: 1px dashed #000;
          margin: 5px 0;
        }
        p, h6 {
          margin: 0;
          padding: 0;
          font-size: 14px;
        }
        table {
          width: 100%;
          padding: 2px;
          border-collapse: collapse;
        }
        th, td {
          font-size: 14px; /* Reduced font size for better fit */
          padding: 2px 0;
          text-align: left;
        }
        th {
          font-weight: bold;
        }
        .text-center {
          text-align: center;
        }
        img{
        height:6rem;
        width:6rem;
        margin: 0;
        border-radius: 50%;
        object-fit:cover;
        }
        .flex{
          display: flex;
        }
          .reason, .doctor-comments{
            margin: .5rem 0
          }
            .justify-between{
        justify-content: space-between;
          }
        .items-center{align-items: center;}
        .text-end {
            text-align: end;
        }
            .uppercase {
    text-transform: uppercase;
}
      `,
    });
  };
  const viewAppointmentDialogFooter = (
    <div className="p-d-flex p-jc-end p-mt-3">
      <Button
        label="Print"
        icon="pi pi-print"
        severity="info"
        outlined
        onClick={() => printRecipt()}
      />
      <Button
        label="Close"
        icon="pi pi-times"
        className=""
        severity="secondary"
        outlined
        onClick={setViewAppointmentDialogVisible}
      />
    </div>
  )
  return (
    <>

      {/* View Appointment Dialog */}
      <Dialog
        visible={visible}
        style={{ width: "50rem", borderRadius: "12px" }}
        header={header}
        modal
        footer={viewAppointmentDialogFooter}
        onHide={onHide}
        position="top"
        draggable={draggable}
      >
        <div id="recipt-content">
          <p className="mb-3 reason">
            <strong>Reason:</strong>
            <p>{selectedAppointment?.appointmentReason}</p>
          </p>
          <hr />
          <label
            htmlFor="doctorComment"
            className="text-lg font-semibold doctor-comments"
          >
            <strong>Doctor Comments: </strong>
          </label>
          <p>{selectedAppointment?.doctorComments}</p>
          <hr />
          <div className="mb-3">
            <p><strong>Doctor:</strong> {selectedAppointment?.referedDoctor?.name || "—"}</p>
            {selectedAppointment?.completedBy && (
              <p>
               <br />
                <span className="text-xs text-gray-500">
                  at {new Date(selectedAppointment.completedBy.completedAt).toLocaleString()}
                </span>
              </p>
            )}
          </div>
          <hr />
          <fieldset className="border rounded-sm p-4">
            <legend className="text-lg font-semibold">Medicines</legend>

            <DataTable value={selectedAppointment?.medicines} showGridlines>
              <Column field="product_name" header="Medicine" />
            
              <Column field="unitType" header="Unit Type" />
              <Column field="quantity" header="Quantity" />

              <Column
                field="dosage"
                header="Dosage"
                body={dosageBodyTemplate}
              />
               <Column
                field="shelfNumber"
                header="Shelf No"
              />
            </DataTable>
          </fieldset>
          <hr />
          <fieldset className="border rounded-sm p-4">
            <legend className="text-lg font-semibold">Procedures</legend>
            <DataTable value={selectedAppointment?.procedures} showGridlines>
              <Column field="name" header="Name" />
              <Column field="type" header="Type" />
              <Column field="fee" header="Fee" />
              <Column
                field="Comments"
                header="Comments"
                body={ProcedureBodyTemplate}
              />
            </DataTable>
          </fieldset>
          <hr className="m-0 p-0" />

          <p className="text-xs text-center">Thanks for you cooperation </p>

          <hr className="m-0 p-0" />

          <p className="uppercase text-xs font-semibold text-center">
            Powered By Barqi Bazar Pvt Ltd
          </p>
          <p className="text-xs text-center">0316-9284259</p>

        </div>
      </Dialog>
    </>
  )
}

export default ViewAppointmentDialog